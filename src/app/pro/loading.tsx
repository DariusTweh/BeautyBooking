export default function LoadingWorkspace() {
  return <div className="fv-workflow" role="status">
    <p className="fv-muted">Loading workspace…</p>
    <div className="fv-skeleton fv-skeleton-title" aria-hidden />
    <div className="fv-skeleton" aria-hidden />
  </div>;
}
