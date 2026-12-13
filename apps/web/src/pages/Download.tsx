import { useEffect, useState } from "react";
import { ChevronDown, Download, ExternalLink, FileText, GitBranch } from "lucide-react";
import { useLanguage } from "../context/LanguageContext";

function resolveSourceRepositoryUrl(value: string | undefined): string {
  if (value) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || url.protocol === "http:") return url.href;
    } catch {
      // Use the upstream repository if the configured URL is invalid.
    }
  }

  return "https://github.com/chebukeks/type-club-monorepo";
}

const sourceRepositoryUrl = resolveSourceRepositoryUrl(import.meta.env.VITE_SOURCE_REPOSITORY_URL);

interface FileInfo {
  file: string;
  size: number;
}

interface PlatformInfo {
  installer?: FileInfo;
  portable?: FileInfo;
  appimage?: FileInfo;
  dmg?: FileInfo;
}

type Architecture = "x64" | "arm64";
type PackageFormat = "appimage" | "deb" | "rpm" | "dmg" | "zip";
type ArchitecturePackages = Partial<Record<Architecture, Partial<Record<PackageFormat, FileInfo>>>>;

interface Manifest {
  version: string;
  releaseDate: string;
  releaseNotes?: string[];
  releaseNotesByLocale?: Partial<Record<"en" | "ru", string[]>>;
  platforms: {
    windows: PlatformInfo | null;
    linux: (PlatformInfo & { architectures?: ArchitecturePackages }) | null;
    macos: (PlatformInfo & { architectures?: ArchitecturePackages }) | null;
  };
}

type DownloadLink = { file: FileInfo | undefined; label: string };
type DownloadGroup = { title?: string; links: DownloadLink[] };

function DownloadButton({ file, label, language }: { file: FileInfo; label: string; language: string }) {
  const isMegabytes = file.size >= 1024 * 1024;
  const size = new Intl.NumberFormat(language, {
    style: "unit",
    unit: isMegabytes ? "megabyte" : "kilobyte",
    maximumFractionDigits: isMegabytes ? 1 : 0,
  }).format(file.size / (isMegabytes ? 1024 * 1024 : 1024));

  return (
    <a
      href={`/downloads/${encodeURIComponent(file.file)}`}
      className="group inline-flex min-h-11 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-900 transition-colors hover:border-blue-300 hover:bg-blue-50/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-gray-800 dark:bg-gray-950 dark:text-gray-100 dark:hover:border-blue-700 dark:hover:bg-blue-950/40"
    >
      <Download size={15} className="shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
      <span>{label}</span>
      <span className="whitespace-nowrap text-xs font-normal tabular-nums text-gray-600 dark:text-gray-400">{size}</span>
    </a>
  );
}

function PlatformRow({ id, title, groups, emptyLabel, language }: {
  id: string;
  title: string;
  groups: DownloadGroup[];
  emptyLabel: string;
  language: string;
}) {
  const available = groups.filter(({ links }) => links.some(({ file }) => Boolean(file)));

  return (
    <section aria-labelledby={id} className="grid gap-4 px-4 py-5 sm:px-6 md:grid-cols-[9rem_minmax(0,1fr)] md:gap-6 md:py-6">
      <h2 id={id} className="flex items-center gap-2 self-start text-lg font-semibold tracking-tight text-gray-900 dark:text-gray-100">
        {title}
        {id === "download-linux" && <img src="/icons/tux.gif" width={21} height={25} className="h-6 w-auto" alt="" />}
      </h2>
      {available.length ? (
        <div className="grid gap-5 sm:grid-cols-2">
          {available.map(({ title: groupTitle, links }) => (
            <div key={groupTitle ?? id} className="space-y-2">
              {groupTitle && <h3 className="text-sm font-medium text-gray-600 dark:text-gray-300">{groupTitle}</h3>}
              <ul className="flex flex-wrap gap-2">
                {links.map(({ file, label }) => file && (
                  <li key={file.file}><DownloadButton file={file} label={label} language={language} /></li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : <p className="text-sm text-gray-600 dark:text-gray-400">{emptyLabel}</p>}
    </section>
  );
}

function architectureGroup(packages: ArchitecturePackages | undefined, arch: Architecture, title: string, formats: [PackageFormat, string][]): DownloadGroup {
  return { title, links: formats.map(([format, label]) => ({ file: packages?.[arch]?.[format], label })) };
}

export default function DownloadPage() {
  const { language, t } = useLanguage();
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [error, setError] = useState(false);
  const windows = manifest?.platforms.windows;
  const linux = manifest?.platforms.linux;
  const macos = manifest?.platforms.macos;
  const windowsGroups = [{ title: "x86-64", links: [
    { file: windows?.installer, label: t("download.setupExe") },
    { file: windows?.portable, label: t("download.portableZip") },
  ] }];
  const linuxFormats: [PackageFormat, string][] = [["appimage", t("download.appImage")], ["deb", "DEB"], ["rpm", "RPM"]];
  const macFormats: [PackageFormat, string][] = [["dmg", "DMG"], ["zip", "ZIP"]];
  const linuxGroups = linux?.architectures ? [
    architectureGroup(linux.architectures, "x64", "x86-64", linuxFormats),
    architectureGroup(linux.architectures, "arm64", "ARM64", linuxFormats),
  ] : [{ title: "x86-64", links: [{ file: linux?.appimage, label: t("download.appImage") }] }];
  const macGroups = macos?.architectures ? [
    architectureGroup(macos.architectures, "arm64", "Apple Silicon", macFormats),
    architectureGroup(macos.architectures, "x64", "Intel", macFormats),
  ] : [{ links: [{ file: macos?.dmg, label: "DMG" }] }];
  const notes = manifest?.releaseNotesByLocale?.[language] ?? manifest?.releaseNotesByLocale?.en ?? manifest?.releaseNotes;
  const hasAppImage = linuxGroups.some(({ links }) => links.some(({ file, label }) => file && label === t("download.appImage")));
  const emptyLabel = t("download.comingSoon");

  useEffect(() => {
    const request = new AbortController();
    fetch("/downloads/latest.json", { signal: request.signal })
      .then((r) => {
        if (!r.ok) throw new Error("not found");
        return r.json();
      })
      .then(setManifest)
      .catch(() => { if (!request.signal.aborted) setError(true); });
    return () => request.abort();
  }, []);

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 md:py-14">
      <div className="mb-7 space-y-2">
        <h1 className="text-3xl font-bold tracking-tight text-gray-900 sm:text-4xl dark:text-gray-100">{t("download.title")}</h1>
        {manifest && (
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t("download.versionDate", { version: manifest.version, date: manifest.releaseDate })}
          </p>
        )}
      </div>

      {manifest ? (
        <div className="divide-y divide-gray-200 rounded-2xl border border-gray-200 bg-white dark:divide-gray-800 dark:border-gray-800 dark:bg-gray-900">
          <PlatformRow id="download-windows" title={t("download.windows")} groups={windowsGroups} emptyLabel={emptyLabel} language={language} />
          <PlatformRow id="download-macos" title={t("download.macos")} groups={macGroups} emptyLabel={emptyLabel} language={language} />
          <PlatformRow id="download-linux" title={t("download.linux")} groups={linuxGroups} emptyLabel={emptyLabel} language={language} />
        </div>
      ) : (
        <p role="status" className="rounded-2xl border border-gray-200 px-4 py-5 text-sm text-gray-600 sm:px-6 dark:border-gray-800 dark:text-gray-400">
          {t(error ? "download.noRelease" : "common.loading")}
        </p>
      )}

      {hasAppImage && (
        <details className="group mt-3 text-sm text-gray-600 dark:text-gray-400">
          <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 rounded-md px-2 hover:text-blue-600 dark:hover:text-blue-400 [&::-webkit-details-marker]:hidden">
            <ChevronDown size={15} className="transition-transform group-open:rotate-180" aria-hidden="true" />
            {t("download.appImageHelp")}
          </summary>
          <p className="px-2 pb-2">{t("download.linuxInstruction")}</p>
        </details>
      )}

      <div className="mt-3 flex flex-wrap items-start gap-x-5 gap-y-1 border-t border-gray-200 pt-3 text-sm dark:border-gray-800">
        <a href={sourceRepositoryUrl} className="inline-flex min-h-11 items-center gap-2 rounded-md px-2 font-medium text-gray-700 hover:text-blue-600 dark:text-gray-300 dark:hover:text-blue-400">
          <GitBranch size={15} aria-hidden="true" />
          {t("download.sourceCode")}
          <ExternalLink size={13} aria-hidden="true" />
        </a>
        {Boolean(notes?.length) && (
          <details className="group min-w-0">
            <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-md px-2 font-medium text-gray-700 hover:text-blue-600 dark:text-gray-300 dark:hover:text-blue-400 [&::-webkit-details-marker]:hidden">
              <FileText size={15} aria-hidden="true" />
              {t("download.whatsNew")}
              <ChevronDown size={15} className="transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>
            <ul className="mb-2 list-disc space-y-1 pl-8 pr-2 text-gray-600 dark:text-gray-400">
              {notes?.map((note, index) => <li key={index}>{note}</li>)}
            </ul>
          </details>
        )}
      </div>
      {manifest && <p className="mt-2 px-2 text-xs text-gray-600 dark:text-gray-400">{t("download.tuxCredit")}</p>}
    </div>
  );
}
