/**
 * What is being shared: the file's name, or a folder's path in its drive, and
 * its size when known. Never shortened: it is the last chance to see that
 * this is the wrong folder, or a file that is still downloading.
 */
export default function ItemLine({ name, detail }: { name: string; detail?: string | null }) {
  return (
    <p className="break-all text-body-03 text-drive-text" title={name}>
      {name}
      {detail ? <span className="ml-2 whitespace-nowrap text-drive-text-muted">{detail}</span> : null}
    </p>
  );
}
