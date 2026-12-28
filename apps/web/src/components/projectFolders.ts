export function folderTrail(path: string) {
  const parts = path.split("/").filter(Boolean);
  return parts.map((name, i) => ({ name, path: parts.slice(0, i + 1).join("/") }));
}

export function projectFolders(paths: string[], articles: { folder: string }[]) {
  const children = new Map<string, string[]>();
  const counts = new Map<string, number>();
  const all = new Set(paths);
  for (const { folder } of articles) {
    for (const { path } of folderTrail(folder)) {
      all.add(path);
      counts.set(path, (counts.get(path) ?? 0) + 1);
    }
  }
  for (const folder of paths) {
    for (const { path } of folderTrail(folder)) all.add(path);
  }
  all.delete("");
  const folders = Array.from(all).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  for (const path of folders) {
    const parent = path.substring(0, path.lastIndexOf("/"));
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)!.push(path);
  }
  counts.set("", articles.length);
  return { children, counts, folders };
}
