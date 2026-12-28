import { CustomerPage } from "@/components/aveeya/CustomerPage";
import "@/components/favored/workspace.css";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <CustomerPage><div className="fv-group-workflow"><main className="fv-workflow" id="main">{children}</main></div></CustomerPage>;
}
