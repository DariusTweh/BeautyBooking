import { WorkspaceMoreLinks } from "@/components/workspace/navigation";
import { WorkspaceHeading } from "@/components/workspace/ui";

export default function More() {
  return <><WorkspaceHeading title="More" /><div className="panel"><WorkspaceMoreLinks /></div></>;
}
