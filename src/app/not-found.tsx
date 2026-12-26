import { Button } from "@/components/aveeya/Button";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { PageHero } from "@/components/aveeya/PageHero";

export default function NotFound() {
  return <CustomerPage>
    <PageHero crumbs={[{ label: "Home", href: "/" }, { label: "Unavailable" }]} title="Page unavailable"
      description="This link may have changed, or the profile may be private."
      actions={<Button href="/find">Find a professional</Button>} />
  </CustomerPage>;
}
