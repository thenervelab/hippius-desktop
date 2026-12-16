'use client';

import { useEffect } from 'react';

import { Button } from '@/components/ui/button';

export default function Error({
    error,
    reset,
}: {
    error: Error & { digest?: string };
    reset: () => void;
}) {
    useEffect(() => {
        // Log the error to console with full details
        console.error('❌ APPLICATION ERROR:', {
            message: error.message,
            stack: error.stack,
            digest: error.digest,
            name: error.name,
            cause: error.cause,
        });

        // Also log to a visible alert for debugging
        if (typeof window !== 'undefined') {
            const errorDetails = `
Error: ${error.message}
Stack: ${error.stack}
Digest: ${error.digest || 'N/A'}
URL: ${window.location.href}
      `.trim();

            console.log('Full error details:', errorDetails);
        }
    }, [error]);

    const label = "text-body-03 text-drive-text";
    const value =
        "mt-1 overflow-x-auto whitespace-pre-wrap break-words font-mono text-body-04 text-drive-text-muted";

    return (
        <div className="flex min-h-screen items-center justify-center bg-drive-canvas p-8">
            <div className="flex w-full max-w-2xl flex-col gap-6 rounded-panel border border-drive-border bg-drive-overlay p-6 shadow-overlay">
                <div className="flex flex-col gap-1">
                    <h2 className="text-[18px] font-medium leading-[22px] tracking-[-0.36px] text-drive-danger">
                        Application Error
                    </h2>
                    <p className="text-body-03 text-drive-text-muted">
                        A client-side exception has occurred
                    </p>
                </div>

                <div className="flex flex-col gap-3 rounded-lg border border-drive-border bg-drive-muted p-4">
                    <div>
                        <span className={label}>Error:</span>
                        <pre className={value}>{error.message}</pre>
                    </div>

                    {error.stack && (
                        <div>
                            <span className={label}>Stack Trace:</span>
                            <pre className={`${value} max-h-64 overflow-y-auto`}>
                                {error.stack}
                            </pre>
                        </div>
                    )}

                    {error.digest && (
                        <div>
                            <span className={label}>Digest:</span>
                            <pre className={value}>{error.digest}</pre>
                        </div>
                    )}

                    {typeof window !== 'undefined' && (
                        <div>
                            <span className={label}>Current URL:</span>
                            <pre className={value}>{window.location.href}</pre>
                        </div>
                    )}
                </div>

                <div className="flex justify-end gap-2.5">
                    <Button
                        type="button"
                        variant="plain"
                        size="compact"
                        onClick={() => window.location.href = '/login'}
                    >
                        Go to Login
                    </Button>
                    <Button
                        type="button"
                        variant="primary"
                        size="compact"
                        onClick={reset}
                    >
                        Try Again
                    </Button>
                </div>

                <div className="flex flex-col gap-1 border-t border-drive-border pt-4 text-body-04 text-drive-text-muted">
                    <p className="text-drive-text">Debugging tips</p>
                    <ul className="list-inside list-disc space-y-1">
                        <li>Open DevTools Console (Cmd+Option+I on Mac)</li>
                        <li>Check for red error messages</li>
                        <li>Look for failed network requests in the Network tab</li>
                        <li>Check localStorage and sessionStorage in Application tab</li>
                    </ul>
                </div>
            </div>
        </div>
    );
}
