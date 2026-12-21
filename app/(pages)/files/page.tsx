"use client";

import { FC, useEffect } from "react";
import { useSetAtom } from "jotai";

import { Drive } from "@/components/page-sections";
import { fileDetailsPanelAtom } from "@/app/lib/global-atoms/fileDetailsAtoms";

const FilesPage: FC = () => {
  // File details is one dialog for the whole layout; one opened from this page
  // closes when the page does.
  const setFileDetails = useSetAtom(fileDetailsPanelAtom);
  useEffect(() => {
    return () => setFileDetails(null);
  }, [setFileDetails]);
  // No title of its own: the top bar names the page ("My Drive", set by
  // <Drive />), as on every other page.
  return <Drive />;
};

export default FilesPage;
