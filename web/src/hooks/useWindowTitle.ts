import { useEffect } from 'react';

// The window (browser tab) title follows the page shown, and goes back to
// what it was when the page is left.
export function useWindowTitle(title: string): void {
  useEffect(() => {
    const before = document.title;
    document.title = title;

    return () => {
      document.title = before;
    };
  }, [title]);
}
