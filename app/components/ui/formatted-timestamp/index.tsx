import React from "react";

import cn from "@/app/lib/utils/cn";
import { formatDate } from "@/app/lib/utils/formatters/formatDate";

interface FormattedTimestampProps {
  timestamp: number;
  className?: string;
}

/** Between 2000 and 2100 read as Unix seconds; anything larger is milliseconds. */
const isSeconds = (timestamp: number) => timestamp > 946684800 && timestamp < 4102444800;

/** A date in a table cell. A dash when it is missing or plainly wrong (before 2000, after 2100). */
const FormattedTimestamp: React.FC<FormattedTimestampProps> = ({ timestamp, className }) => {
  const date = new Date(isSeconds(timestamp) ? timestamp * 1000 : timestamp);
  const year = date.getFullYear();
  if (!timestamp || Number.isNaN(year) || year < 2000 || year > 2100) {
    return <span className="text-drive-text-subtle">—</span>;
  }

  const text = formatDate(date);
  return (
    <div className={cn("self-start text-left text-base font-medium text-drive-text-subtle", className)}>
      {/* The whole date on hover: a narrow column cuts it short. */}
      <div className="truncate" title={text}>
        {text}
      </div>
    </div>
  );
};

export default FormattedTimestamp;
