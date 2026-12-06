interface ErrorMessageProps {
  title: string;
  message: string;
}

/** An error with its message and a link that reloads the page. */
export function ErrorMessage({ title, message }: ErrorMessageProps) {
  return (
    <div role="alert" className="space-y-2">
      <p className="font-medium text-red-700">{title}</p>
      <p className="text-sm text-stone-700">{message}</p>
      <p>
        <a
          href={window.location.href}
          onClick={(event) => {
            event.preventDefault();
            window.location.reload();
          }}
          className="text-amber-800 underline"
        >
          Try again
        </a>
      </p>
    </div>
  );
}
