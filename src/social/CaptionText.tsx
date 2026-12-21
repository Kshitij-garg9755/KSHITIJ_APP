import { Link } from "react-router-dom";

const HASHTAG_PATTERN = /(#[a-zA-Z0-9_]{1,50})/g;

export function CaptionText({ text, dark = false }: { text: string; dark?: boolean }) {
  const parts = text.split(HASHTAG_PATTERN);
  return (
    <>
      {parts.map((part, index) => {
        if (part.startsWith("#") && part.length > 1) {
          return (
            <Link
              key={`${part}-${index}`}
              to={`/explore?tag=${encodeURIComponent(part.slice(1))}`}
              className={`font-semibold hover:underline ${dark ? "text-sky-300" : "text-primary"}`}
            >
              {part}
            </Link>
          );
        }
        return <span key={index}>{part}</span>;
      })}
    </>
  );
}
