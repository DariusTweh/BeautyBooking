import Image from "next/image";
import { FavoredWordmark } from "@/components/favored/ui";
import "@/components/favored/workspace.css";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <div className="fv-auth">
    <header className="fv-topbar">
      <div className="fv-topbar-inner">
        <FavoredWordmark home />
      </div>
    </header>
    <div className="fv-auth-main">
      <div className="fv-auth-layout">
        <div className="fv-auth-content fv-workflow">{children}</div>
        <div className="fv-auth-photo">
          <Image src="/editorial/favored/14-banner-professional.jpg" alt="" fill
            sizes="(min-width: 768px) 50vw, 100vw" preload />
        </div>
      </div>
    </div>
  </div>;
}
