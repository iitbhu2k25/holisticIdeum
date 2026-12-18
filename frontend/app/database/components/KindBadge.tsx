import { KIND_LABEL, type DbItem } from "../items";
import { KIND_STYLE } from "./ui";

export default function KindBadge({ kind }: { kind: DbItem["kind"] }) {
  const { badge, Icon } = KIND_STYLE[kind];
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${badge}`}>
      <Icon className="h-3 w-3" /> {KIND_LABEL[kind]}
    </span>
  );
}
