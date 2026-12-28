// Merlin (AST-585): drag a chat onto a group, or back onto the main list. The chat's ⋯ menu does the same
// without a mouse.
import { DragEvent, useEffect, useState } from 'react';
import { atom, useRecoilState, useSetRecoilState } from 'recoil';

import { SidebarThread, groupIdOf } from './chatOrganization';

interface DraggedChat {
  id: string;
  groupId: string | null;
}

export const draggedChatState = atom<DraggedChat | undefined>({
  key: 'MerlinDraggedChat',
  default: undefined
});

// Props for a chat's link. Links carry their address when dragged; that keeps working outside the sidebar.
export function useChatDragSource() {
  const setDragged = useSetRecoilState(draggedChatState);
  return (thread: SidebarThread) => ({
    draggable: true,
    onDragStart: (e: DragEvent<HTMLAnchorElement>) => {
      e.dataTransfer.setData('text/uri-list', e.currentTarget.href);
      // Later, because Chrome cancels a drag when the page changes during dragstart.
      setTimeout(() =>
        setDragged({ id: thread.id, groupId: groupIdOf(thread) })
      );
    },
    onDragEnd: () => {
      setTimeout(() => setDragged(undefined));
    }
  });
}

// A place to drop a chat: a group, or the main list when groupId is null.
export function useChatDropTarget(
  groupId: string | null,
  onDropChat: (threadId: string, groupId: string | null) => void
) {
  const [dragged, setDragged] = useRecoilState(draggedChatState);
  const [isOver, setIsOver] = useState(false);
  const accepts = Boolean(dragged) && dragged?.groupId !== groupId;

  useEffect(() => {
    if (!accepts) setIsOver(false);
  }, [accepts]);

  return {
    accepts,
    isOver: accepts && isOver,
    dropProps: {
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!accepts) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        setIsOver(true);
      },
      onDragLeave: (e: DragEvent<HTMLElement>) => {
        // Also fires when the pointer only moves onto a child.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setIsOver(false);
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        if (!accepts || !dragged) return;
        e.preventDefault();
        // The moved chat's old row is gone by now, so its dragend may never come.
        setDragged(undefined);
        onDropChat(dragged.id, groupId);
      }
    }
  };
}

// Ends a drag whose row disappeared midway (a list reload): no dragend arrives for it.
export function useDragCleanup() {
  const [dragged, setDragged] = useRecoilState(draggedChatState);
  useEffect(() => {
    if (!dragged) return;
    const end = () => setDragged(undefined);
    window.addEventListener('pointerdown', end);
    return () => window.removeEventListener('pointerdown', end);
  }, [dragged]);
}
