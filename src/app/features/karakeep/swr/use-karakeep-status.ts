import useSWR from "swr";
import { fetchKarakeepStatus, karakeepKeys } from "@/app/features/karakeep/api/karakeep-api";

/** Whether the server has Karakeep configured; false while loading or on error. */
export function useKarakeepEnabled() {
  const { data } = useSWR(karakeepKeys.status(), fetchKarakeepStatus, {
    revalidateOnFocus: false,
  });
  return data?.enabled ?? false;
}
