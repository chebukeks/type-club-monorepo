import "./articleCover.css";

export default function ArticleCover({ src }: { src?: string | null }) {
  if (!src) return null;

  return (
    <span className="article-cover" aria-hidden="true">
      <img
        key={src}
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={(event) => { event.currentTarget.dataset.loaded = ""; }}
      />
    </span>
  );
}
