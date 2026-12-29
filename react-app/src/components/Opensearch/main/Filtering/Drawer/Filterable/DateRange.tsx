import { TZDate } from "@date-fns/tz";
import { endOfDay, format, startOfMonth, startOfQuarter, sub } from "date-fns";
import { Calendar as CalendarIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { opensearch } from "shared-types";

import { Button, Calendar, Input, Popover, PopoverContent, PopoverTrigger } from "@/components";
import { cn } from "@/utils";

type Props = Omit<React.HTMLAttributes<HTMLDivElement>, "onChange" | "value" | "onSelect"> & {
  value: opensearch.RangeValue;
  onChange: (val: opensearch.RangeValue) => void;
  className?: string;
  timeZone?: string;
};

export const DATE_FORMAT = "MM/dd/yyyy";
export const DATE_DISPLAY_FORMAT = "LLL dd, y";

export function FilterableDateRange({ value, onChange, className, timeZone = "UTC" }: Props) {
  const [open, setOpen] = useState(false);
  const fromValue = useMemo(() => {
    return value?.gte
      ? format(new TZDate(new Date(value?.gte).toISOString(), timeZone), DATE_FORMAT)
      : "";
  }, [value.gte, timeZone]);
  const toValue = useMemo(() => {
    return value?.lte
      ? format(new TZDate(new Date(value?.lte).toISOString(), timeZone), DATE_FORMAT)
      : "";
  }, [value.lte, timeZone]);
  const selectedDate = useMemo(() => {
    return {
      from: fromValue !== "" ? new Date(fromValue) : undefined,
      to: toValue !== "" ? new Date(toValue) : undefined,
    };
  }, [fromValue, toValue]);

  const handleClose = (updateOpen: boolean) => {
    setOpen(updateOpen);
  };

  const getDateRange = (
    startDate: Date | undefined,
    endDate: Date | undefined,
  ): opensearch.RangeValue => {
    const gte = startDate
      ? new Date(
          new TZDate(
            startDate.getFullYear(),
            startDate.getMonth(),
            startDate.getDate(),
            0,
            0,
            0,
            0,
            timeZone,
          ).getTime(),
        ).toISOString()
      : undefined;
    const lte = endDate
      ? new Date(
          new TZDate(
            endDate.getFullYear(),
            endDate.getMonth(),
            endDate.getDate(),
            23,
            59,
            59,
            999,
            timeZone,
          ).getTime(),
        ).toISOString()
      : undefined;

    return {
      gte,
      lte,
    };
  };

  // UTC's date turns over during the US evening, so UTC filters keep the browser's date
  const getToday = () => (timeZone === "UTC" ? new Date() : new TZDate(Date.now(), timeZone));

  const setPresetRange = (range: string) => {
    const today = getToday();
    let startDate = today;
    if (range === "quarter") {
      startDate = startOfQuarter(today);
    } else if (range === "month") {
      startDate = startOfMonth(today);
    } else if (range === "week") {
      startDate = sub(today, { days: 6 });
    }

    onChange(getDateRange(startDate, today));
  };

  // Calendar props
  const today = getToday();
  const disableDates = [
    { after: endOfDay(new Date(today.getFullYear(), today.getMonth(), today.getDate())) },
  ];

  const onSelect = (d: any) => {
    if (!!d?.from && !!d.to) {
      onChange(getDateRange(d.from, d.to));
    } else if (!d?.from && !d?.to) {
      onChange({ gte: undefined, lte: undefined });
    } else if (d?.from && !d?.to) {
      onChange(getDateRange(d.from, d.from));
    }
  };

  const label = useMemo(() => {
    const from = fromValue ? format(new Date(fromValue), DATE_DISPLAY_FORMAT) : "";
    const to = toValue ? format(new Date(toValue), DATE_DISPLAY_FORMAT) : "";

    if (from && to) return `${from} - ${to}`;
    if (from) return `${from}`;
    return "Pick a date";
  }, [fromValue, toValue]);

  return (
    <div className={cn("flex items-center", className)}>
      <Popover open={open} onOpenChange={handleClose}>
        <PopoverTrigger>
          <div
            id="date"
            className={cn(
              "flex items-center w-[270px] border-[1px] border-black p-2 justify-start text-left font-normal",
              !value && "text-muted-foreground",
            )}
          >
            <CalendarIcon className="mr-2 h-4 w-4" />
            {label}
          </div>
        </PopoverTrigger>
        <PopoverContent
          className="min-w-fit lg:w-auto p-0"
          align="start"
          side="left"
          sideOffset={1}
        >
          <div className="hidden lg:block">
            <Calendar
              disabled={disableDates}
              initialFocus
              mode="range"
              defaultMonth={selectedDate?.from}
              selected={selectedDate}
              numberOfMonths={2}
              className="bg-white"
              onSelect={onSelect}
            />
          </div>
          <div className="lg:hidden flex align-center">
            <Calendar
              disabled={disableDates}
              initialFocus
              mode="range"
              defaultMonth={selectedDate?.from}
              selected={selectedDate}
              numberOfMonths={1}
              className="bg-white"
              onSelect={onSelect}
            />
          </div>
          <div className="flex flex-row gap-2 lg:gap-4 w-min-[300px] lg:w-[320px] p-2 m-auto">
            <Input value={fromValue} placeholder="mm/dd/yyyy" className="text-md" />
            <p>-</p>
            <Input value={toValue} placeholder="mm/dd/yyyy" className="text-md" />
          </div>
          <div className="flex w-full flex-wrap lg:flex-row p-1">
            <div className="w-1/2 lg:w-1/4 p-1">
              <Button className="w-full" onClick={() => setPresetRange("today")}>
                Today
              </Button>
            </div>
            <div className="w-1/2 lg:w-1/4 p-1">
              <Button className="w-full" onClick={() => setPresetRange("week")}>
                Last 7 Days
              </Button>
            </div>
            <div className="w-1/2 lg:w-1/4 p-1">
              <Button className="w-full" onClick={() => setPresetRange("month")}>
                Month To Date
              </Button>
            </div>
            <div className="w-1/2 lg:w-1/4 p-1">
              <Button className="w-full" onClick={() => setPresetRange("quarter")}>
                Quarter To Date
              </Button>
            </div>
          </div>
        </PopoverContent>
      </Popover>
      <Button className="text-white" onClick={() => onChange({ gte: undefined, lte: undefined })}>
        Clear
      </Button>
    </div>
  );
}
