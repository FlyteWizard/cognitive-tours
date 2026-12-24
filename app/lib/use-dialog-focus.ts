import { useEffect, type RefObject } from "react";

const FOCUSABLE_SELECTOR =
  'input:not([type="hidden"]):not(:disabled), button:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, a[href], [tabindex]:not([tabindex="-1"])';

export function useDialogFocus(
  active: boolean,
  dialogRef: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!active) return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const scope = () =>
      dialog.querySelector<HTMLElement>(
        '[role="alertdialog"][aria-modal="true"]',
      ) ?? dialog;
    const focusable = (container: HTMLElement) =>
      Array.from(
        container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter(
        (element) =>
          element.getClientRects().length > 0 && !element.closest("[inert]"),
      );
    const focusFirst = () => {
      const currentScope = scope();
      (focusable(currentScope)[0] ?? currentScope).focus();
    };

    focusFirst();

    const handleFocus = (event: FocusEvent) => {
      const currentScope = scope();
      if (
        event.target instanceof Node &&
        !currentScope.contains(event.target)
      ) {
        focusFirst();
      }
    };
    const handleTab = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const currentScope = scope();
      const items = focusable(currentScope);
      const current = items.indexOf(document.activeElement as HTMLElement);
      if (items.length === 0) {
        event.preventDefault();
        currentScope.focus();
      } else if (event.shiftKey && current <= 0) {
        event.preventDefault();
        items[items.length - 1].focus();
      } else if (
        !event.shiftKey &&
        (current === -1 || current === items.length - 1)
      ) {
        event.preventDefault();
        items[0].focus();
      }
    };

    document.addEventListener("focusin", handleFocus);
    document.addEventListener("keydown", handleTab, true);
    return () => {
      document.removeEventListener("focusin", handleFocus);
      document.removeEventListener("keydown", handleTab, true);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [active, dialogRef]);
}
