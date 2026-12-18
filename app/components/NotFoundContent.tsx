import { Button } from "@/components/ui/button";

/** A page that does not exist: the same card as the crash page (`error.tsx`). */
const NotFoundContent = () => (
  <div className="flex h-screen w-full flex-1 items-center justify-center overflow-y-auto bg-drive-canvas p-8">
    <div className="flex w-full max-w-[440px] flex-col gap-6 rounded-panel border border-drive-border bg-drive-overlay p-3 font-geist shadow-overlay">
      <div className="flex flex-col gap-1">
        <h1 className="text-[18px] font-medium leading-[22px] tracking-[-0.36px] text-drive-text">
          This page does not exist
        </h1>
        <p className="text-body-03 text-drive-text-muted">
          It may have moved. Your files are where you left them.
        </p>
      </div>
      <div className="flex justify-end">
        <Button asLink href="/" variant="primary" size="xs">
          Open Overview
        </Button>
      </div>
    </div>
  </div>
);

export default NotFoundContent;
