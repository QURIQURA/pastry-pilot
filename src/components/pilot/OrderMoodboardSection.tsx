import { MoodboardCanvas, type MoodboardSource } from "@/components/boards/MoodboardCanvas";
import { orderMoodboardItemsQuery } from "@/lib/queries";

/** ORDER 상세 맨 위 MOOD BOARD — 디자인 무드보드와 같은 캔버스를 order_moodboard_items에 연결한다. */
export function OrderMoodboardSection({ orderId }: { orderId: string }) {
  return (
    <MoodboardCanvas
      source={{
        // 두 테이블은 소속 컬럼(order_id / board_id)만 다르다.
        table: "order_moodboard_items" as unknown as MoodboardSource["table"],
        folder: orderId,
        scopeFields: { order_id: orderId },
        query: orderMoodboardItemsQuery(orderId) as unknown as MoodboardSource["query"],
      }}
    />
  );
}
