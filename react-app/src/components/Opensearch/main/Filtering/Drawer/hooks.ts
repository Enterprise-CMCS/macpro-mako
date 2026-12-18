import { useEffect, useMemo, useState } from "react";
import { opensearch, SEATOOL_STATUS } from "shared-types";

import { useGetUser } from "@/api";
import { checkMultiFilter, removeDraftStatusFilters, useOsAggregate, useOsUrl } from "@/components";
import { useLabelMapping } from "@/hooks";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import { sendGAEvent } from "@/utils/ReactGA/SendGAEvent";

import { useFilterDrawerContext } from "../FilterProvider";
import * as C from "./consts";

type FilterGroup = Partial<Record<opensearch.main.Field, C.DrawerFilterableGroup>>;

export const useFilterState = () => {
  const { data: user } = useGetUser();
  const url = useOsUrl();

  const isCms = !!user?.isCms && user.user?.role !== "helpdesk";

  const filters: FilterGroup = (() => {
    // ------------------------ SPAS ------------------------ //
    if (url.state.tab === "spas") {
      return {
        [C.SELECT_STATE.field]: C.SELECT_STATE,
        [C.CHECK_AUTHORITY.field]: C.CHECK_AUTHORITY,
        [C.CHECK_REQUEST_TYPE.field]: C.CHECK_REQUEST_TYPE,
        ...(() => {
          if (isCms) return { [C.CHECK_CMSSTATUS.field]: C.CHECK_CMSSTATUS };
          return { [C.CHECK_STATESTATUS.field]: C.CHECK_STATESTATUS };
        })(),
        [C.BOOL_RAIWITHDRAWENABLED.field]: C.BOOL_RAIWITHDRAWENABLED,
        [C.DATE_INITIALSUBMISSION.field]: C.DATE_INITIALSUBMISSION,
        [C.DATE_FINALDISPOSITION.field]: C.DATE_FINALDISPOSITION,
        [C.DATE_LATESTPACKAGEACTIVITY.field]: C.DATE_LATESTPACKAGEACTIVITY,
        [C.DATE_RAIREQUESTED.field]: C.DATE_RAIREQUESTED,
        [C.DATE_RAIRECEIVED.field]: C.DATE_RAIRECEIVED,
        [C.SELECT_CPOC.field]: C.SELECT_CPOC,
        [C.SELECT_SUBMITTEDBY.field]: C.SELECT_SUBMITTEDBY,
      };
    }

    // ------------------------ WAIVERS ------------------------ //
    if (url.state.tab === "waivers") {
      return {
        [C.SELECT_STATE.field]: C.SELECT_STATE,
        [C.CHECK_AUTHORITY.field]: C.CHECK_AUTHORITY,
        [C.CHECK_ACTIONTYPE.field]: C.CHECK_ACTIONTYPE,
        ...(() => {
          if (isCms) return { [C.CHECK_CMSSTATUS.field]: C.CHECK_CMSSTATUS };
          return { [C.CHECK_STATESTATUS.field]: C.CHECK_STATESTATUS };
        })(),
        [C.BOOL_RAIWITHDRAWENABLED.field]: C.BOOL_RAIWITHDRAWENABLED,
        [C.DATE_INITIALSUBMISSION.field]: C.DATE_INITIALSUBMISSION,
        [C.DATE_FINALDISPOSITION.field]: C.DATE_FINALDISPOSITION,
        [C.DATE_LATESTPACKAGEACTIVITY.field]: C.DATE_LATESTPACKAGEACTIVITY,
        [C.DATE_RAIRECEIVED.field]: C.DATE_RAIRECEIVED,
        [C.SELECT_CPOC.field]: C.SELECT_CPOC,
      };
    }

    return {};
  })();

  return useState(filters);
};

export const triggerGAEvent = (field: opensearch.main.Field, value: opensearch.FilterValue) => {
  // --- GA4 Event Tracking Logic ---
  const filterKey = field;
  let eventValue: string;

  // Format the `value` parameter based on its data type.
  if (field === C.SELECT_SUBMITTEDBY.field || field === C.SELECT_CPOC.field) {
    // names are personal data and must not reach analytics
    eventValue = "(redacted)";
  } else if (typeof value === "string") {
    eventValue = value;
  } else if (Array.isArray(value)) {
    // For a 'terms' filter, join the array. If empty, the filter was cleared.
    eventValue = value.length > 0 ? value.join(", ") : "(cleared)";
  } else if (value && typeof value === "object" && ("gte" in value || "lte" in value)) {
    // For a 'range' filter, create a readable string.
    const range = value as opensearch.RangeValue;
    eventValue = `${range.gte ?? "min"} - ${range.lte ?? "max"}`;
  } else if (value === null || value === undefined) {
    // Handle cases where the filter is explicitly cleared.
    eventValue = "(cleared)";
  } else {
    // Fallback for any other data types.
    eventValue = JSON.stringify(value);
  }

  sendGAEvent("dash_filter_change", {
    filter_key: filterKey,
    value: eventValue,
  });
};

export const useFilterDrawer = () => {
  const url = useOsUrl();
  const drawer = useFilterDrawerContext();
  const [filters, setFilters] = useFilterState();
  const isSaveInProgressEnabled = useFeatureFlag("SAVE_IN_PROGRESS");
  const activeUrlFilters = useMemo(
    () =>
      isSaveInProgressEnabled ? url.state.filters : removeDraftStatusFilters(url.state.filters),
    [isSaveInProgressEnabled, url.state.filters],
  );

  const [accordionValues, setAccordionValues] = useState<string[]>([]);
  const labelMap = useLabelMapping();
  const _aggs = useOsAggregate();

  const onFilterChange = (field: opensearch.main.Field) => {
    return (value: opensearch.FilterValue) => {
      setFilters((state) => {
        triggerGAEvent(field, value);

        const updateState = { ...state, [field]: { ...state[field], value } };
        // find all filter values to update
        const updateFilters = Object.values(updateState).filter((FIL) => {
          if (FIL.type === "terms") {
            const value = FIL.value as string[];
            return value?.length;
          }

          if (FIL.type === "range") {
            const value = FIL.value as opensearch.RangeValue;
            return !!value?.gte && !!value?.lte;
          }

          if (FIL.type === "match") {
            if (FIL.value === null) return false;
          }

          return true;
        });

        // this changes the tanstack query; which is used to query the data
        url.onSet((state) => ({
          ...state,
          filters: updateFilters,
          pagination: { ...state.pagination, number: 0 },
        }));

        return updateState;
      });
    };
  };

  const onAccordionChange = (updateAccordion: string[]) => {
    setAccordionValues(updateAccordion);
  };

  const onFilterReset = () => {
    url.onSet((s) => ({
      ...s,
      filters: [],
      pagination: { ...s.pagination, number: 0 },
    }));
  };

  const filtersApplied = checkMultiFilter(activeUrlFilters, 1);

  // update filter display based on url query
  useEffect(() => {
    if (!drawer.drawerOpen) return;
    const updateAccordions = [...accordionValues] as any[];
    setFilters((currentFilters) => {
      // Set the new filters state based on the current filter data
      return Object.entries(currentFilters).reduce((STATE, [KEY, VAL]) => {
        const updateFilter = activeUrlFilters.find((FIL) => FIL.field === KEY);

        // Determine the new value for the filter based on the URL state
        const value = (() => {
          if (updateFilter) {
            updateAccordions.push(KEY);
            return updateFilter.value;
          }
          if (VAL.type === "terms") return [] as string[];
          if (VAL.type === "match") return null;
          return { gte: undefined, lte: undefined } as opensearch.RangeValue;
        })();

        // Update the state with the new value for this filter
        STATE[KEY] = { ...VAL, value };

        return STATE;
      }, {} as any);
    });
    setAccordionValues(updateAccordions);
    // accordionValues is intensionally left out of this dependency array because it could cause looping
  }, [activeUrlFilters, drawer.drawerOpen, setFilters]); // eslint-disable-line react-hooks/exhaustive-deps

  const aggs = useMemo(() => {
    return Object.entries(_aggs || {}).reduce(
      (STATE, [KEY, AGG]) => {
        return {
          ...STATE,
          [KEY]: AGG.buckets
            .filter((BUCK) => isSaveInProgressEnabled || BUCK.key !== SEATOOL_STATUS.DRAFT)
            .map((BUCK) => ({
              id: BUCK.key.replaceAll(" ", ""),
              label: `${labelMap[BUCK.key] || BUCK.key}`,
              value: BUCK.key,
            }))
            // Request Type codes need to be in alphabetical order
            .sort((a, b) =>
              KEY === C.CHECK_REQUEST_TYPE.field
                ? Intl.Collator("en").compare(a.label, b.label)
                : Intl.Collator("en").compare(a.value, b.value),
            ),
        };
      },
      {} as Record<opensearch.main.Field, { id: string; label: string; value: string }[]>,
    );
  }, [_aggs, isSaveInProgressEnabled, labelMap]);

  return {
    aggs,
    drawer,
    accordionValues,
    filters,
    filtersApplied,
    onFilterReset,
    onFilterChange,
    onAccordionChange,
  };
};
