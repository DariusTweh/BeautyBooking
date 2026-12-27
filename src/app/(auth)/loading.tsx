export default function LoadingAuth() {
  return <div role="status" className="fv-stack">
    <p>Loading your account…</p>
    <div className="fv-skeleton" aria-hidden />
  </div>;
}
