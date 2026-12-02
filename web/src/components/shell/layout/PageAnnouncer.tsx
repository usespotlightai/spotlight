type PageAnnouncerProps = {
  title: string;
};

// A page opened in place makes no sound of its own: this says its name to a
// screen reader when it changes.
export function PageAnnouncer({ title }: PageAnnouncerProps) {
  return (
    <p role="status" aria-live="polite" className="sr-only">
      {title}
    </p>
  );
}
