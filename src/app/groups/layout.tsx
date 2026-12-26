import { CustomerPage } from "@/components/aveeya/CustomerPage";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <CustomerPage>{children}</CustomerPage>;
}
