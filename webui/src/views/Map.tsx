import { Segmented } from "../ui";
import NodesMap from "./map/NodesMap";
import TracksMap from "./map/TracksMap";

const MODES = [
  { value: "map", label: "Nodes" },
  { value: "tracks", label: "Tracks" },
] as const;
export type MapMode = (typeof MODES)[number]["value"];

export default function MapView({ mode, focus }: { mode: MapMode; focus: number | null }) {
  const View = mode === "map" ? NodesMap : TracksMap;
  return (
    <View
      // A node picked elsewhere starts the view afresh, centred on it.
      key={`${mode}/${focus}`}
      focus={focus}
      modes={
        <div className="shadow-lg">
          <Segmented options={MODES} value={mode} onChange={(m) => (location.hash = m)} />
        </div>
      }
    />
  );
}
