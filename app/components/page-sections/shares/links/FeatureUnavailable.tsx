import { AbstractIconWrapper, Icons } from "@/components/ui";

export default function FeatureUnavailable() {
  return (
    <div className="flex flex-col items-center justify-center text-center px-6 py-10 bg-white dark:bg-black-600 border border-grey-dark-100 dark:border-black-300 rounded-[8px]">
      <AbstractIconWrapper className="size-10 mb-2.5">
        <Icons.Link className="absolute size-5 text-grey-40 dark:text-grey-dark-600" />
      </AbstractIconWrapper>
      <h3 className="text-grey-10 dark:text-grey-light-100 font-medium text-sm">File sharing unavailable</h3>
      <p className="text-xs text-grey-60 dark:text-grey-dark-600 mt-1 max-w-sm">
        The connected server doesn&apos;t advertise the file-sharing capability. Update the server, or
        connect to one that supports public links.
      </p>
    </div>
  );
}
