import dopaAquariumSvg from "./assets/dopa-aquarium.svg";

export function Axolotl({
  hunger,
  eating,
  dragging,
  onMouseDown,
  onClick,
}: {
  hunger: number;
  eating: boolean;
  dragging?: boolean;
  onMouseDown?: (e: React.MouseEvent) => void;
  onClick?: () => void;
}) {
  const mood = hunger > 66 ? "sad" : hunger < 35 ? "happy" : "meh";
  return (
    <div
      className={`axo-wrap ${mood} ${eating ? "eat" : ""} ${dragging ? "grabbed" : ""}`}
      onMouseDown={onMouseDown}
      onClick={onClick}
      aria-label="Dopaminix"
    >
      <img src={dopaAquariumSvg} className="axo-img" alt="Dopaminix" draggable={false} />
    </div>
  );
}
