import { Footer } from "./Footer";
import { MotionProvider } from "./MotionProvider";
import { Navbar } from "./Navbar";
import Transition from "./Transition";

export function CustomerPage({ children, bookingPath, location, className, animate = true }: {
  children: React.ReactNode;
  bookingPath?: string;
  location?: string;
  className?: string;
  animate?: boolean;
}) {
  const content = <>
    <Navbar bookingPath={bookingPath} location={location} />
    {animate ? <Transition>{children}</Transition> : children}
    <Footer />
  </>;
  return <div data-aveeya className={className}>
    {animate ? <MotionProvider>{content}</MotionProvider> : content}
  </div>;
}
