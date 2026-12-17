use std::{env, fs, path::PathBuf};

fn main() {
    println!("cargo:rustc-check-cfg=cfg(update_e2e)");
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    for language in ["ru", "en", "en-suggest"] {
        let input = format!("gen/spelling/{language}.txt");
        println!("cargo:rerun-if-changed={input}");
        let text = fs::read_to_string(input).expect("Run npm run tauri:ui before building Tauri");
        let mut words: Vec<_> = text.lines().filter(|line| !line.is_empty()).collect();
        words.sort_unstable();
        words.dedup();
        let set = fst::Set::from_iter(words).expect("sorted dictionary");
        fs::write(out.join(format!("{language}.fst")), set.as_fst().as_bytes()).unwrap();
    }
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/macos.m");
        println!("cargo:rustc-link-lib=framework=WebKit");
        println!("cargo:rustc-link-lib=framework=AppKit");
        cc::Build::new()
            .file("src/macos.m")
            .flag("-fobjc-arc")
            .compile("typeclub_mac");
    }
    tauri_build::build()
}
