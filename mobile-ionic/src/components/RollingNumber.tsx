import "./RollingNumber.css";

export default function RollingNumber({
  text,
  direction,
}: {
  text: string;
  direction: "up" | "down";
}): React.JSX.Element {
  return (
    <span className={`sq-rolling sq-rolling-${direction}`} aria-label={text}>
      <span className="sq-visually-hidden">{text}</span>
      <span aria-hidden="true">
        {Array.from(text).map((character, index) => (
          <span
            className={/\d/.test(character) ? "sq-digit-window" : undefined}
            key={index}
          >
            <span
              className={/\d/.test(character) ? "sq-digit" : undefined}
              key={character}
            >
              {character}
            </span>
          </span>
        ))}
      </span>
    </span>
  );
}
