import { Footer } from "./Footer";
import { MotionProvider } from "./MotionProvider";
import { Navbar } from "./Navbar";
import Transition from "./Transition";

export function CustomerPage({ children, bookingPath, location }: {
  children: React.ReactNode;
  bookingPath?: string;
  location?: string;
}) {
  return <div data-aveeya>
    <MotionProvider>
      <Navbar bookingPath={bookingPath} location={location} />
      <Transition>{children}</Transition>
      <Footer />
    </MotionProvider>
  </div>;
}
