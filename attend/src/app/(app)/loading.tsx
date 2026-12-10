/** Shows as soon as a nav link is tapped, while the page's data is read: its title and rows. */
export default function Loading() {
  return <div className="page-wrap loading-page" role="status" aria-label="Loading">
    <header className="page-header" aria-hidden="true">
      <span className="loading-bar loading-eyebrow" />
      <span className="loading-bar loading-title" />
      <span className="loading-bar loading-intro" />
    </header>
    <section className="panel" aria-hidden="true">
      {Array.from({ length: 8 }, (_, row) => <div className="loading-row" key={row}>
        <span className="loading-bar loading-avatar" />
        <span className="loading-bar loading-name" />
      </div>)}
    </section>
  </div>;
}
