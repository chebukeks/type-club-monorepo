import { useLanguage } from "../context/LanguageContext";
import { useEffect, useRef, useState } from "react";
import {
  PanelLeftClose,
  PanelTopClose,
  Search,
  Share2,
  User,
  Settings,
  Globe,
  EyeOff,
  RotateCw,
  Folder,
  FileText,
  ChevronDown,
} from "lucide-react";

const DESIGN_WIDTH = 620;

/**
 * Статическая векторная 1:1 реплика окна десктопного приложения Type Club.
 * На узких мобильных экранах (< 620px) пропорционально масштабирует десктопное окно,
 * сохраняя его альбомное соотношение сторон.
 */
export default function DesktopAppPreview() {
  const { t } = useLanguage();
  const files = [t("showcase.camp"), t("showcase.gear"), t("showcase.map"), t("showcase.notes"), t("showcase.photos")].map(name => name + ".md");
  const outline = [t("showcase.demoTitle"), t("showcase.demoSub"), t("showcase.route")];
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [scaledHeight, setScaledHeight] = useState<number | null>(null);

  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;

    const updateScale = () => {
      const w = outer.clientWidth;
      if (w > 0 && w < DESIGN_WIDTH) {
        const s = w / DESIGN_WIDTH;
        setScale(s);
        setScaledHeight(Math.round(inner.offsetHeight * s));
      } else {
        setScale(1);
        setScaledHeight(null);
      }
    };

    updateScale();
    const ro = new ResizeObserver(updateScale);
    ro.observe(outer);
    return () => ro.disconnect();
  }, []);

  const isScaled = scale < 1;

  return (
    <div
      ref={outerRef}
      aria-hidden="true"
      className="w-full rounded-2xl border border-[#d8d8dc] dark:border-[#2d2e32] bg-[#f3f3f3] dark:bg-[#1e1f22] shadow-2xl overflow-hidden select-none pointer-events-none text-left font-sans"
      style={scaledHeight !== null ? { height: `${scaledHeight}px` } : undefined}
    >
      <div
        ref={innerRef}
        style={
          isScaled
            ? {
                width: `${DESIGN_WIDTH}px`,
                transform: `scale(${scale})`,
                transformOrigin: "top left",
              }
            : undefined
        }
      >
        {/* Шапка окна (TitleBar) */}
        <div className="h-8 px-2.5 flex items-center justify-between bg-[#f3f3f3] dark:bg-[#1e1f22] relative text-[#6e6e6e] dark:text-[#6a6e78]">
          {/* Левая группа: кнопки панелей + меню */}
          <div className="flex items-center gap-1.5">
            <span className="w-5 h-5 flex items-center justify-center rounded text-[#7a7a7a] dark:text-[#6a6e78]">
              <PanelLeftClose size={12} />
            </span>
            <span className="w-5 h-5 flex items-center justify-center rounded text-[#7a7a7a] dark:text-[#6a6e78]">
              <PanelTopClose size={12} />
            </span>
            <div className="flex items-center gap-3 ml-1 text-[10.5px] font-medium text-[#2c2c2c] dark:text-[#cccccc]">
              <span>{t("showcase.menuFile")}</span>
              <span>{t("showcase.menuEdit")}</span>
              <span>{t("showcase.menuView")}</span>
            </div>
          </div>

          {/* Центральный переключатель режимов: Seamless | Raw | Preview */}
          <div className="flex items-center rounded-md bg-[#e9e9eb] dark:bg-[#17181b] p-0.5 gap-0.5">
            <span className="px-2 py-0.5 text-[10px] font-semibold rounded bg-white dark:bg-[#232428] text-[#1e1e1e] dark:text-[#e1e1e3] shadow-2xs border border-[#dedede] dark:border-[#323338]">
              {t("showcase.editorMode")}
            </span>
            <span className="px-2 py-0.5 text-[10px] font-medium text-[#8a8a8e] dark:text-[#6a6e78]">
              {t("showcase.rawMode")}
            </span>
            <span className="px-2 py-0.5 text-[10px] font-medium text-[#8a8a8e] dark:text-[#6a6e78]">
              {t("showcase.previewMode")}
            </span>
          </div>

          {/* Правая группа: иконки действий и кнопки управления окном */}
          <div className="flex items-center gap-2.5 text-[#8a8a8e] dark:text-[#6a6e78]">
            <Search size={11} />
            <Share2 size={11} />
            <User size={11} className="text-blue-600" />
            <Settings size={11} />
            <div className="flex items-center gap-2.5 ml-1 pl-1">
              <svg width="8" height="1" viewBox="0 0 10 1" className="fill-current">
                <rect width="10" height="1" />
              </svg>
              <svg
                width="8"
                height="8"
                viewBox="0 0 10 10"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.1"
              >
                <rect x="0.5" y="0.5" width="9" height="9" />
              </svg>
              <svg
                width="8"
                height="8"
                viewBox="0 0 10 10"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.2"
              >
                <line x1="1" y1="1" x2="9" y2="9" />
                <line x1="9" y1="1" x2="1" y2="9" />
              </svg>
            </div>
          </div>
        </div>

        {/* Основная рабочая область: Sidebar + Редактор */}
        <div className="flex bg-[#f3f3f3] dark:bg-[#1e1f22]">
          {/* Левый сайдбар */}
          <div className="w-[195px] shrink-0 flex flex-col px-2 pb-2 pt-0.5">
            {/* Заголовок и иконки */}
            <div className="h-6 px-1.5 flex items-center justify-between">
              <span className="text-[9px] font-semibold uppercase tracking-widest text-[#8e8e93] dark:text-[#6a6e78]">
                {t("showcase.docs")}
              </span>
              <div className="flex items-center gap-1.5 text-[#8e8e93] dark:text-[#6a6e78]">
                <Globe size={10} />
                <EyeOff size={10} />
                <RotateCw size={10} />
                <Folder size={10} />
              </div>
            </div>

            {/* Поле поиска по файлам */}
            <div className="mx-0.5 my-1 px-2 py-1 rounded-md bg-[#eaeaea] dark:bg-[#2a2b30] border border-[#dfdfdf] dark:border-[#32333a] flex items-center gap-1.5 text-[9.5px] text-[#999999] dark:text-[#6a6e78]">
              <Search size={9.5} className="shrink-0" />
              <span className="truncate">{t("showcase.search")}</span>
            </div>

            {/* Дерево файлов и оглавление */}
            <div className="mt-1 space-y-0.5 text-[9.5px]">
              {files.slice(0, 3).map((name) => (
                <div
                  key={name}
                  className="px-1.5 py-1 rounded flex items-center gap-1.5 text-[#4a4a4a] dark:text-[#a0a4ab]"
                >
                  <FileText
                    size={10.5}
                    className="shrink-0 text-blue-600"
                  />
                  <span className="truncate">{name}</span>
                </div>
              ))}

              {/* Активный файл */}
              <div className="px-1 py-1 rounded-md bg-[#e2e2e5] dark:bg-[#2a2d33] flex items-center gap-1 text-[#1e1e1e] dark:text-[#e1e1e3] font-medium">
                <ChevronDown
                  size={9.5}
                  className="shrink-0 text-[#7a7a7e] dark:text-[#8a8e98]"
                />
                <FileText
                  size={10.5}
                  className="shrink-0 text-blue-600"
                />
                <span className="truncate">{t("showcase.file")}</span>
              </div>

              {/* Оглавление открытого документа */}
              <div className="pl-3 pr-1 py-0.5 space-y-1 text-[8.5px] text-[#8a8a8e] dark:text-[#6a6e78]">
                {outline.map((item, index) => (
                  <div
                    key={item}
                    className={`truncate ${index ? "pl-2" : ""}`}
                  >
                    {item}
                  </div>
                ))}
              </div>

              {files.slice(3).map((name) => (
                <div
                  key={name}
                  className="px-1.5 py-1 rounded flex items-center gap-1.5 text-[#4a4a4a] dark:text-[#a0a4ab]"
                >
                  <FileText
                    size={10.5}
                    className="shrink-0 text-blue-600"
                  />
                  <span className="truncate">{name}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Правая панель: Вкладки + Лист документа */}
          <div className="flex-1 min-w-0 flex flex-col pr-1.5 pb-1.5">
            {/* Панель вкладок (TabBar) */}
            <div className="h-7 flex items-center gap-1 px-1 text-[9.5px] overflow-hidden">
              <div className="px-2 py-1 rounded-md text-[#8e8e93] dark:text-[#6a6e78] flex items-center gap-1 min-w-0">
                <FileText size={10} className="shrink-0 opacity-60" />
                <span className="truncate">{files[0]}</span>
              </div>
              <div className="flex px-2 py-1 rounded-md text-[#8e8e93] dark:text-[#6a6e78] items-center gap-1 min-w-0">
                <FileText size={10} className="shrink-0 opacity-60" />
                <span className="truncate">{files[3]}</span>
              </div>
              <div className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#1a1b1e] border border-[#e0e0e0] dark:border-[#2d2e32] text-[#1e1e1e] dark:text-[#e1e1e3] font-medium shadow-2xs flex items-center gap-1.5 min-w-0">
                <FileText
                  size={10}
                  className="shrink-0 text-[#6e6e6e] dark:text-[#a0a4ab]"
                />
                <span className="truncate">{t("showcase.file")}</span>
              </div>
            </div>

            {/* Карточка редактора */}
            <div className="flex-1 rounded-xl border border-[#e0e0e0] dark:border-[#2d2e32] bg-white dark:bg-[#1a1b1e] px-7 pt-5 pb-3 relative overflow-hidden">
              {/* Полоса прокрутки справа */}
              <div className="absolute right-1 top-2.5 w-1 h-24 rounded-full bg-[#d0d0d0] dark:bg-[#3a3d44]" />

              {/* Заголовок документа H1 */}
              <h3 className="text-[16px] font-bold leading-[1.22] tracking-tight text-[#1e1e1e] dark:text-[#e8eaed] mb-2">
                {t("showcase.demoTitle")}
              </h3>
              <div className="text-[13px] leading-relaxed text-[#414146] dark:text-[#d0d1db]">
                <p>{t("showcase.demoLead").split("**").join("")}</p>
                <p className="my-3">{t("showcase.demoLine")} {t("showcase.advice")}</p>
                <h4 className="font-bold mb-2">{t("showcase.demoSub")}</h4>
                {t("showcase.demoList").split("\n").map(line =>
                  <div key={line} className="mb-1">
                    <span className="text-[var(--brand)]">{line.startsWith("- [x]") ? "☑" : "☐"}</span> {line.slice(6)}
                  </div>
                )}
                <h4 className="font-bold mt-4 mb-2">{t("showcase.route")}</h4>
                <table className="w-full text-[12px] text-left">
                  <thead className="bg-black/5 dark:bg-white/10">
                    <tr><th className="p-2">{t("showcase.stop")}</th><th>{t("showcase.time")}</th></tr>
                  </thead>
                  <tbody>
                    {[t("showcase.camp"), t("showcase.lake"), t("showcase.pass")].map((place, i) =>
                      <tr key={place} className="border-b border-black/10 dark:border-white/10">
                        <td className="p-2">{place}</td><td>{["06:00","08:00","10:00"][i]}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
