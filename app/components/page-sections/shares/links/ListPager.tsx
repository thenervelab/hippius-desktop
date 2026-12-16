import { Pagination } from "@/components/ui/table";
import { resolveFolderListPage } from "@/components/page-sections/drive/folder-list/folderListPaging";

import { SHARES_PAGE_SIZE } from "./useListPage";

/** The pager under a list, drawn only once the list outgrows a page. */
export default function ListPager({
  view,
  total,
  setPage,
}: {
  view: ReturnType<typeof resolveFolderListPage>;
  total: number;
  setPage: (page: number) => void;
}) {
  if (!view.showPager) return null;
  return (
    <Pagination
      className="px-4 py-3 border-t border-[#E3E3E3] dark:border-[#313131]"
      currentPage={view.page}
      totalPages={view.totalPages}
      setPage={setPage}
      totalCount={total}
      pageSize={SHARES_PAGE_SIZE}
    />
  );
}
