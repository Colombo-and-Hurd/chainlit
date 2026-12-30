// Merlin (AST-585): the user's chat groups, as collapsible sections above the dated chat list.
import { cn } from '@/lib/utils';
import {
  ChevronRight,
  Ellipsis,
  Folder,
  FolderOpen,
  Pencil,
  Plus,
  Trash2
} from 'lucide-react';
import { ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRecoilState, useRecoilValue } from 'recoil';

import { Loader } from '@/components/Loader';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem
} from '@/components/ui/sidebar';

import { useChatDropTarget } from './chatDrag';
import {
  ChatGroup,
  SidebarThread,
  chatGroupsState,
  chatSortState,
  groupDialogState,
  groupThreadsState,
  openGroupsState,
  sortThreads
} from './chatOrganization';
import { useChatOrganization } from './useChatOrganization';

interface ChatGroupsProps {
  renderThread: (thread: SidebarThread) => ReactNode;
  onDropChat: (threadId: string, groupId: string | null) => void;
}

export function ChatGroups({ renderThread, onDropChat }: ChatGroupsProps) {
  const { t } = useTranslation();
  const groups = useRecoilValue(chatGroupsState);
  const [, setDialog] = useRecoilState(groupDialogState);

  if (!groups) return null;

  return (
    <SidebarGroup id="chat-groups">
      <SidebarGroupLabel>
        {t('threadHistory.groups.title', 'Groups')}
      </SidebarGroupLabel>
      <SidebarGroupAction
        id="new-chat-group"
        title={t('threadHistory.groups.new', 'New group…')}
        onClick={() => setDialog({ mode: 'create' })}
      >
        <Plus />
        <span className="sr-only">
          {t('threadHistory.groups.new', 'New group…')}
        </span>
      </SidebarGroupAction>
      <SidebarGroupContent>
        <SidebarMenu>
          {groups.length === 0 ? (
            <p className="px-2 py-1 text-xs text-muted-foreground">
              {t(
                'threadHistory.groups.emptyList',
                'Create a group with +, then drag chats in or use a chat’s ⋯ menu.'
              )}
            </p>
          ) : (
            groups.map((group) => (
              <GroupSection
                key={group.id}
                group={group}
                renderThread={renderThread}
                onDropChat={onDropChat}
              />
            ))
          )}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

function GroupSection({
  group,
  renderThread,
  onDropChat
}: ChatGroupsProps & { group: ChatGroup }) {
  const { t } = useTranslation();
  const sort = useRecoilValue(chatSortState);
  const entry = useRecoilValue(groupThreadsState)[group.id];
  const [openGroups, setOpenGroups] = useRecoilState(openGroupsState);
  const [, setDialog] = useRecoilState(groupDialogState);
  const { loadGroupThreads } = useChatOrganization();
  const { isOver, dropProps } = useChatDropTarget(group.id, onDropChat);
  const isOpen = openGroups.includes(group.id);

  useEffect(() => {
    if (isOpen && !entry) loadGroupThreads(group.id);
  }, [isOpen, entry, group.id]);

  const toggle = () =>
    setOpenGroups((prev) =>
      isOpen ? prev.filter((id) => id !== group.id) : [...prev, group.id]
    );

  const FolderIcon = isOpen ? FolderOpen : Folder;

  return (
    <SidebarMenuItem
      id={`chat-group-${group.id}`}
      className={cn(
        'rounded-md',
        isOver && 'bg-sidebar-accent ring-2 ring-sidebar-ring'
      )}
      {...dropProps}
    >
      <SidebarMenuButton
        onClick={toggle}
        aria-expanded={isOpen}
        className="relative h-9 group/chatgroup"
      >
        <ChevronRight
          className={cn(
            'h-4 w-4 shrink-0 text-muted-foreground transition-transform',
            isOpen && 'rotate-90'
          )}
        />
        <FolderIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{group.name}</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <div
              role="button"
              aria-label={t('threadHistory.groups.options', 'Group options')}
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
              }}
              className={cn(
                buttonVariants({ variant: 'ghost', size: 'icon' }),
                'absolute z-20 bottom-0 top-0 right-0 text-muted-foreground bg-sidebar-accent hover:bg-sidebar-accent opacity-0 group-hover/chatgroup:opacity-100 focus:opacity-100'
              )}
            >
              <Ellipsis />
            </div>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem
              onClick={(e) => {
                e.stopPropagation();
                setDialog({ mode: 'rename', group });
              }}
            >
              {t('threadHistory.groups.rename', 'Rename group')}
              <Pencil className="ml-auto h-4 w-4" />
            </DropdownMenuItem>
            <DropdownMenuItem
              className="text-red-500 focus:text-red-500"
              onClick={(e) => {
                e.stopPropagation();
                setDialog({ mode: 'delete', group });
              }}
            >
              {t('threadHistory.groups.delete', 'Delete group')}
              <Trash2 className="ml-auto h-4 w-4" />
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuButton>
      {isOpen ? (
        <SidebarMenu className="ml-4 w-auto border-l border-sidebar-border pl-1">
          {entry?.threads.length
            ? sortThreads(entry.threads, sort).map(renderThread)
            : null}
          {entry?.loading ? (
            <div className="flex items-center justify-center p-2">
              <Loader />
            </div>
          ) : null}
          {entry?.error ? (
            <div className="flex items-center gap-1 px-2 py-1 text-xs text-muted-foreground">
              {t(
                'threadHistory.groups.loadFailed',
                'Couldn’t load this group’s chats.'
              )}
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() =>
                  loadGroupThreads(group.id, entry.nextCursor != null)
                }
              >
                {t('threadHistory.groups.retry', 'Retry')}
              </Button>
            </div>
          ) : null}
          {entry &&
          !entry.loading &&
          !entry.error &&
          entry.threads.length === 0 &&
          entry.nextCursor == null ? (
            <p className="px-2 py-1 text-xs text-muted-foreground">
              {t('threadHistory.groups.empty', 'No chats in this group yet.')}
            </p>
          ) : null}
          {entry &&
          !entry.loading &&
          !entry.error &&
          entry.nextCursor != null ? (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 justify-start px-2 text-xs text-muted-foreground"
              onClick={() => loadGroupThreads(group.id, true)}
            >
              {t('threadHistory.groups.showMore', 'Show more')}
            </Button>
          ) : null}
        </SidebarMenu>
      ) : null}
    </SidebarMenuItem>
  );
}

// The create / rename / delete dialogs, rendered once by the thread list.
export function GroupDialogs({
  onCreated
}: {
  onCreated: (group: ChatGroup, moveThreadId?: string) => void;
}) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useRecoilState(groupDialogState);
  const { createGroup, renameGroup, deleteGroup } = useChatOrganization();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setName(dialog?.mode === 'rename' ? dialog.group.name : '');
  }, [dialog]);

  const close = () => {
    if (!busy) setDialog(undefined);
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
      setDialog(undefined);
    } catch {
      // The API client already showed the server's message (a taken name, too many groups, ...).
    } finally {
      setBusy(false);
    }
  };

  const submitName = () => {
    if (!dialog || !name.trim() || busy) return;
    if (dialog.mode === 'create') {
      run(async () => {
        const group = await createGroup(name.trim());
        // Not awaited: the group exists now, so a failed move must not keep this dialog open.
        onCreated(group, dialog.moveThreadId);
      });
    } else if (dialog.mode === 'rename') {
      run(() => renameGroup(dialog.group.id, name.trim()));
    }
  };

  const isNameDialog = dialog?.mode === 'create' || dialog?.mode === 'rename';

  return (
    <>
      <Dialog open={isNameDialog} onOpenChange={(open) => !open && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {dialog?.mode === 'rename'
                ? t('threadHistory.groups.rename', 'Rename group')
                : t('threadHistory.groups.createTitle', 'New group')}
            </DialogTitle>
            <DialogDescription>
              {dialog?.mode === 'create' && dialog.moveThreadId
                ? t(
                    'threadHistory.groups.createAndMoveDescription',
                    'The chat will move into the new group.'
                  )
                : t(
                    'threadHistory.groups.createDescription',
                    'Groups keep related chats together, for example by client or case.'
                  )}
            </DialogDescription>
          </DialogHeader>
          <form
            className="my-4"
            onSubmit={(e) => {
              e.preventDefault();
              submitName();
            }}
          >
            <Input
              id="chat-group-name"
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              placeholder={t(
                'threadHistory.groups.namePlaceholder',
                'Group name'
              )}
              autoFocus
            />
          </form>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={close}
              disabled={busy}
            >
              {t('common.actions.cancel')}
            </Button>
            <Button
              type="button"
              onClick={submitName}
              disabled={busy || !name.trim()}
            >
              {t('common.actions.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={dialog?.mode === 'delete'}
        onOpenChange={(open) => !open && close()}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('threadHistory.groups.deleteTitle', {
                defaultValue: 'Delete “{{name}}”?',
                name: dialog?.mode === 'delete' ? dialog.group.name : ''
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                'threadHistory.groups.deleteDescription',
                'Only the group is deleted. Its chats move back to your chat list.'
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-row gap-2 sm:gap-0">
            <AlertDialogCancel className="mt-0" disabled={busy}>
              {t('common.actions.cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                if (dialog?.mode === 'delete') {
                  const group = dialog.group;
                  run(() => deleteGroup(group));
                }
              }}
            >
              {t('common.actions.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
