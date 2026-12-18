"use client";

import { useCallback, useMemo } from "react";
import { useDatasets } from "../shared/components/DatasetCatalog";
import { fromDataset, type DbItem } from "./items";

/** Everything shown in the database: datasets recorded in the database. */
export function useDatabaseItems(_enabled = true) {
  const { datasets, error: uploadError, loading: uploadsLoading, reload } = useDatasets();

  const items = useMemo<DbItem[]>(
    () => datasets.filter((d) => d.status === "ready").map(fromDataset),
    [datasets],
  );
  const refresh = useCallback(() => { reload(true); }, [reload]);

  return { items, loading: uploadsLoading, uploadError, layerError: "", refresh };
}
