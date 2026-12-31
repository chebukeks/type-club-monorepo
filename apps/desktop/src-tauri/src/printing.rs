use crate::Response;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{
    Mutex,
    atomic::{AtomicU64, Ordering},
    mpsc,
};
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[derive(Default, Deserialize, Serialize, Clone)]
#[serde(default, rename_all = "camelCase")]
pub struct Options {
    document_path: Option<String>,
    page_size: Option<String>,
    landscape: bool,
    page_numbers: bool,
}

#[derive(Serialize)]
pub struct Source {
    html: String,
    options: Options,
}

pub struct Job {
    label: String,
    source: Option<Source>,
    parameters: String,
    result: mpsc::Sender<Response<Vec<u8>>>,
}

pub type Jobs = Mutex<Option<Job>>;

#[tauri::command]
pub fn print_source(window: WebviewWindow, jobs: tauri::State<'_, Jobs>) -> Response<Source> {
    jobs.lock()
        .unwrap()
        .as_mut()
        .filter(|j| j.label == window.label())
        .and_then(|j| j.source.take())
        .ok_or_else(|| "PDF_SOURCE".into())
}

#[cfg(windows)]
fn print(
    window: WebviewWindow,
    parameters: String,
    result: mpsc::Sender<Response<Vec<u8>>>,
) -> Response<()> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use windows::core::{HSTRING, w};

    window
        .with_webview(move |webview| {
            let tx = result.clone();
            let callback = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                move |status, json| {
                    let bytes = status
                        .ok()
                        .and_then(|_| serde_json::from_str::<serde_json::Value>(&json).ok())
                        .and_then(|v| STANDARD.decode(v["data"].as_str()?).ok())
                        .filter(|data| data.starts_with(b"%PDF-"))
                        .ok_or_else(|| "PDF_RENDER".to_string());
                    let _ = tx.send(bytes);
                    Ok(())
                },
            ));
            // SAFETY: with_webview runs on the controller's STA thread. WebView2
            // retains the completion handler and copies the JSON during this call.
            let started = unsafe {
                webview.controller().CoreWebView2().and_then(|view| {
                    view.CallDevToolsProtocolMethod(
                        w!("Page.printToPDF"),
                        &HSTRING::from(parameters),
                        &callback,
                    )
                })
            };
            if let Err(error) = started {
                let _ = result.send(Err(error.to_string()));
            }
        })
        .map_err(|e| e.to_string())
}

#[cfg(unix)]
fn print(
    window: WebviewWindow,
    parameters: String,
    result: mpsc::Sender<Response<Vec<u8>>>,
) -> Response<()> {
    let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
    let path = dir.path().join("export.pdf");
    let params: serde_json::Value = serde_json::from_str(&parameters).map_err(|e| e.to_string())?;
    let landscape = params["landscape"] == true;
    let letter = params["paperWidth"] == 8.5;
    let finish = move || {
        let bytes = std::fs::read(dir.path().join("export.pdf"))
            .ok()
            .filter(|data| data.starts_with(b"%PDF-"))
            .ok_or_else(|| "PDF_RENDER".to_string());
        let _ = result.send(bytes);
    };
    window
        .with_webview(move |webview| {
            #[cfg(target_os = "linux")]
            {
                use webkit2gtk::PrintOperationExt;
                let op = webkit2gtk::PrintOperation::new(&webview.inner());
                let settings = gtk::PrintSettings::new();
                settings.set_printer("Print to File");
                settings.set("output-file-format", Some("pdf"));
                settings.set(
                    "output-uri",
                    Some(tauri::Url::from_file_path(path).unwrap().as_str()),
                );
                let setup = gtk::PageSetup::new();
                setup.set_paper_size(&gtk::PaperSize::new(Some(if letter {
                    "na_letter"
                } else {
                    "iso_a4"
                })));
                if landscape {
                    setup.set_orientation(gtk::PageOrientation::Landscape);
                }
                setup.set_top_margin(0., gtk::Unit::Mm);
                setup.set_bottom_margin(0., gtk::Unit::Mm);
                setup.set_left_margin(0., gtk::Unit::Mm);
                setup.set_right_margin(0., gtk::Unit::Mm);
                op.set_page_setup(&setup);
                op.set_print_settings(&settings);
                op.connect_finished(move |_| finish());
                op.print();
            }
            #[cfg(target_os = "macos")]
            {
                unsafe extern "C" {
                    fn tc_print(
                        view: *mut std::ffi::c_void,
                        path: *const std::ffi::c_char,
                        landscape: bool,
                        letter: bool,
                    );
                }
                let name = std::ffi::CString::new(path.as_os_str().as_encoded_bytes()).unwrap();
                // SAFETY: the WKWebView and temporary path are live throughout synchronous printing on the UI thread.
                unsafe {
                    tc_print(webview.inner().cast(), name.as_ptr(), landscape, letter);
                }
                finish();
            }
        })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn print_ready(
    window: WebviewWindow,
    jobs: tauri::State<'_, Jobs>,
    ready: bool,
) -> Response<()> {
    let (params, tx) = {
        let jobs = jobs.lock().unwrap();
        let job = jobs
            .as_ref()
            .filter(|j| j.label == window.label())
            .ok_or("PDF_SOURCE")?;
        (job.parameters.clone(), job.result.clone())
    };
    if ready && print(window, params, tx.clone()).is_ok() {
        return Ok(());
    }
    let _ = tx.send(Err("PDF_RENDER".into()));
    Ok(())
}

// WebKit does not consistently implement CSS page margin counters. Add the
// footer after pagination and keep the original vector content and fonts.
#[cfg(unix)]
fn number_pages(bytes: &[u8]) -> lopdf::Result<Vec<u8>> {
    use lopdf::{Document, dictionary};
    let mut pdf = Document::load_mem(bytes)?;
    let font = pdf.add_object(dictionary! {
        "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica",
    });
    for (number, id) in pdf.get_pages() {
        let page = pdf.get_dictionary(id)?;
        let bounds = page.get(b"MediaBox")?.as_array()?;
        let width = bounds[2].as_float()? - bounds[0].as_float()?;
        let mut resources = pdf.get_dict_in_dict(page, b"Resources")?.clone();
        let mut fonts = pdf
            .get_dict_in_dict(&resources, b"Font")
            .cloned()
            .unwrap_or_default();
        fonts.set("TCFooter", font);
        resources.set("Font", fonts);
        pdf.get_dictionary_mut(id)?.set("Resources", resources);
        let x = width / 2. - 2.78 * number.to_string().len() as f32;
        let footer = format!("q BT /TCFooter 10 Tf 0.33 g {x} 20 Td ({number}) Tj ET Q");
        pdf.add_page_contents(id, footer.into_bytes())?;
    }
    let mut output = Vec::new();
    pdf.save_to(&mut output)?;
    Ok(output)
}

async fn render(app: AppHandle, source: Source) -> Response<Vec<u8>> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let label = format!("print-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let (tx, rx) = mpsc::channel();
    let (width, height) = if source.options.page_size.as_deref() == Some("Letter") {
        (8.5, 11.0)
    } else {
        (210.0 / 25.4, 297.0 / 25.4)
    };
    #[cfg(unix)]
    let numbered = source.options.page_numbers;
    let parameters = serde_json::json!({
        "landscape":source.options.landscape,"paperWidth":width,"paperHeight":height,
        "printBackground":true,"preferCSSPageSize":true,
        "marginTop":0,"marginBottom":0,"marginLeft":0,"marginRight":0
    })
    .to_string();
    let jobs = app.state::<Jobs>();
    {
        let mut current = jobs.lock().unwrap();
        if current.is_some() {
            return Err("PDF_BUSY".into());
        }
        *current = Some(Job {
            label: label.clone(),
            source: Some(source),
            parameters,
            result: tx,
        });
    }
    let result = match WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("print.html".into()))
        .visible(false)
        .focused(false)
        .skip_taskbar(true)
        .on_navigation(|url| url.path() == "/print.html")
        .build()
    {
        Ok(window) => {
            let bytes = tauri::async_runtime::spawn_blocking(move || {
                rx.recv_timeout(Duration::from_secs(60))
            })
            .await
            .ok()
            .and_then(Result::ok)
            .unwrap_or_else(|| Err("PDF_RENDER".into()));
            let _ = window.destroy();
            bytes
        }
        Err(e) => Err(e.to_string()),
    };
    jobs.lock().unwrap().take();
    #[cfg(unix)]
    if numbered {
        return number_pages(&result?).map_err(|_| "PDF_RENDER".to_string());
    }
    result
}

#[tauri::command]
pub async fn export_pdf(
    app: AppHandle,
    html: String,
    default_name: PathBuf,
    options: Options,
) -> Response<bool> {
    use std::io::Write;
    let name = default_name.with_extension("pdf");
    let Some(selection) = rfd::AsyncFileDialog::new()
        .add_filter("PDF", &["pdf"])
        .set_file_name(name.file_name().unwrap_or_default().to_string_lossy())
        .save_file()
        .await
    else {
        return Ok(false);
    };
    let path = selection.path();
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"))
    {
        return Err("Expected .pdf".into());
    }
    let bytes = render(app, Source { html, options }).await?;
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().ok_or("Missing directory")?)
        .map_err(|e| e.to_string())?;
    temp.write_all(&bytes).map_err(|e| e.to_string())?;
    temp.persist(path).map_err(|e| e.to_string())?;
    Ok(true)
}

#[cfg(all(test, any(windows, target_os = "linux")))]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires desktop WebView and built print.html"]
    fn webview_pdf() {
        use base64::{Engine, engine::general_purpose::STANDARD};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("заметка.md");
        let mut ws = crate::Workspace::default();
        ws.select_file(&path).unwrap();
        let png = STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8DAAMIM/4EUABvyA/22+ef2AAAAAElFTkSuQmCC").unwrap();
        std::fs::write(dir.path().join("тест 1.png"), png).unwrap();
        let (tx, rx) = mpsc::channel();
        let mut ctx = tauri::generate_context!();
        ctx.config_mut().app.windows.clear();
        let app = tauri::Builder::default()
            .any_thread()
            .manage(Mutex::new(ws))
            .register_uri_scheme_protocol("typeclub-image",crate::media::protocol)
            .manage(Jobs::default())
            .invoke_handler(tauri::generate_handler![print_source, print_ready])
            .setup(move |app| {
                // Keep the event loop alive while the print view closes and the PDF is processed.
                WebviewWindowBuilder::new(app, "main", WebviewUrl::External("about:blank".parse().unwrap()))
                    .visible(false).build()?;
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let result = render(
                        handle.clone(),
                        Source {
                            html: concat!("<html><body><nav style='page-break-after:always;break-after:page'><h1>Type Club PDF</h1><a href='#table'>Проверка</a><img width='48' src='./тест%201.png'></nav>",
                                "<section id='table'><table><thead><tr><th>Table</th></tr></thead>",
                                "<tbody><tr><td>Ячейка</td></tr></tbody></table>",
                                "<div class='mermaid'>flowchart LR\nA[Start] --> B[Finish]</div>",
                                "<div class='mermaid'>invalid-diagram-source</div></section></body></html>")
                                .into(),
                            options: Options {
                                landscape: true,
                                page_size: Some("Letter".into()),
                                page_numbers: true,
                                document_path: Some(path.to_string_lossy().into_owned()),
                            },
                        },
                    )
                    .await;
                    let _ = tx.send(result);
                    handle.exit(0);
                });
                Ok(())
            })
            .build(ctx)
            .unwrap();
        app.run_return(|_, _| {});
        let bytes = rx.recv_timeout(Duration::from_secs(5)).unwrap().unwrap();
        if std::env::var_os("TYPE_CLUB_KEEP_PRINT_SAMPLE").is_some() {
            std::fs::write("target/print-sample.pdf", &bytes).unwrap();
        }
        let pages = pdf_extract::extract_text_from_mem_by_pages(&bytes).unwrap();
        let [first, second] = pages.as_slice() else {
            panic!("Expected two pages, got {pages:?}");
        };
        assert!(
            first.contains("Type Club PDF")
                && first.contains("Проверка")
                && !first.contains("Ячейка")
                && first.contains('1'),
            "{first}"
        );
        let pdf = pdf_extract::Document::load_mem(&bytes).unwrap();
        assert_eq!(pdf.get_pages().len(), 2);
        assert!(
            second.contains("Ячейка")
                && second.contains("Start")
                && second.contains("Finish")
                && !second.contains("flowchart")
                // WebKit can position monospace glyphs separately in the PDF.
                && second.replace(' ', "").contains("invalid-diagram-source")
                && second.contains('2'),
            "{second}"
        );
        assert!(
            pdf.objects.values().any(|obj| obj
                .as_stream()
                .ok()
                .and_then(|stream| stream.dict.get(b"Subtype").ok())
                .and_then(|subtype| subtype.as_name().ok())
                == Some(b"Image")),
            "local image missing from PDF"
        );
        let size = pdf
            .get_dictionary(pdf.get_pages()[&1])
            .unwrap()
            .get(b"MediaBox")
            .unwrap()
            .as_array()
            .unwrap();
        assert!(
            (size[2].as_float().unwrap() - 792.0).abs() < 2.0
                && (size[3].as_float().unwrap() - 612.0).abs() < 2.0
        );
    }
}
