"use client";

import { useEffect, useRef, useState, useMemo } from "react";
import { initialise } from "./functions";
import { GraphsheetData } from "./types";
import { DEFAULT_GRAPH_DATA } from "./constants";
import { errorMessage } from "@/app/lib/utils/errorUtils";

const useGraph = (graphData?: Partial<GraphsheetData>) => {
  const data: GraphsheetData = useMemo(
    () => ({ ...DEFAULT_GRAPH_DATA, ...(graphData || {}) }),
    [graphData]
  );
  // The sheet is drawn with the data of its first render; a later change does
  // not start it again.
  const firstData = useRef(data);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let disposed = false;
    let stop: (() => void) | null = null;

    initialise(canvas)
      .then(({ render, cleanup }) => {
        // Gone while the shaders compiled: let the GPU resources go at once.
        if (disposed) {
          cleanup();
          return;
        }
        const observer = new ResizeObserver(() => render(firstData.current));
        observer.observe(canvas);
        stop = () => {
          observer.disconnect();
          cleanup();
        };
        setLoaded(true);
      })
      .catch((err) => {
        if (!disposed) setError(errorMessage(err));
      });

    return () => {
      disposed = true;
      stop?.();
    };
  }, []);

  return { canvasRef, loaded, error };
};

export default useGraph;
