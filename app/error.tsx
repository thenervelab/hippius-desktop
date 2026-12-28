'use client';

import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';

export default function Error({
    error,
    reset,
}: {
    error: Error & { digest?: string };
    reset: () => void;
}) {
    useEffect(() => {
        // Without the address: it can belong to a sign-in.
        console.error('Application error:', {
            message: error.message,
            stack: error.stack,
            digest: error.digest,
            name: error.name,
            cause: error.cause,
        });
    }, [error]);

    // What "Copy details" puts on the clipboard: the message, the stack and
    // the digest. Not the address, which a sign-in link could make carry a
    // token.
    const details = [
        `Error: ${error.message}`,
        error.stack ? `Stack:\n${error.stack}` : null,
        error.digest ? `Digest: ${error.digest}` : null,
    ]
        .filter(Boolean)
        .join('\n\n');

    const [copied, setCopied] = useState(false);
    const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(
        () => () => {
            if (resetTimer.current) clearTimeout(resetTimer.current);
        },
        [],
    );

    const copyDetails = async () => {
        try {
            await navigator.clipboard.writeText(details);
        } catch {
            return;
        }
        setCopied(true);
        if (resetTimer.current) clearTimeout(resetTimer.current);
        resetTimer.current = setTimeout(() => setCopied(false), 2000);
    };

    return (
        <div className="flex h-screen w-full flex-1 items-center justify-center overflow-y-auto bg-drive-canvas p-8">
            <div className="flex w-full max-w-[440px] flex-col gap-6 rounded-panel border border-drive-border bg-drive-overlay p-3 font-geist shadow-overlay">
                <div className="flex flex-col gap-1">
                    <h2 className="text-[18px] font-medium leading-[22px] tracking-[-0.36px] text-drive-text">
                        Something went wrong
                    </h2>
                    <p className="text-body-03 text-drive-text-muted">
                        Your files are safe. Try again, or restart Hippius if it keeps happening.
                    </p>
                </div>

                <details className="group rounded-lg border border-drive-border bg-drive-muted px-3 py-2">
                    <summary className="cursor-pointer select-none text-body-03 text-drive-text">
                        Details
                    </summary>
                    <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words font-mono text-body-04 text-drive-text-muted">
                        {details}
                    </pre>
                </details>

                <div className="flex justify-end gap-2.5">
                    <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        onClick={copyDetails}
                    >
                        {copied ? 'Copied' : 'Copy details'}
                    </Button>
                    <Button
                        type="button"
                        variant="primary"
                        size="xs"
                        onClick={reset}
                    >
                        Try again
                    </Button>
                </div>
            </div>
        </div>
    );
}
