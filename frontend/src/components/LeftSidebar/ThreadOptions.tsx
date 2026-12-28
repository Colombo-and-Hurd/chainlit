import { cn } from '@/lib/utils';
import {
  Check,
  Ellipsis,
  FolderInput,
  FolderMinus,
  FolderPlus,
  Share2,
  Trash2
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Pencil } from '@/components/icons/Pencil';
import { buttonVariants } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';

import { Translator } from '../i18n';
import type { ChatGroup } from './chatOrganization';

// Merlin (AST-585): present only when the server offers chat groups.
export interface MoveToGroupOptions {
  groups: ChatGroup[];
  currentGroupId: string | null;
  onMove: (groupId: string | null) => void;
  onNewGroup: () => void;
}

interface Props {
  onDelete: () => void;
  onRename: () => void;
  onShare?: () => void;
  moveToGroup?: MoveToGroupOptions;
  className?: string;
}

export default function ThreadOptions({
  onDelete,
  onRename,
  onShare,
  moveToGroup,
  className
}: Props) {
  const { t } = useTranslation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <div
          onClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
          }}
          id="thread-options"
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'icon' }),
            'focus:ring-0 focus:ring-offset-0 focus-visible:ring-0 focus-visible:ring-offset-0 text-muted-foreground',
            className
          )}
        >
          <Ellipsis />
        </div>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-[9rem]" align="start" forceMount>
        <DropdownMenuItem
          id="rename-thread"
          onClick={(e) => {
            e.stopPropagation();
            onRename();
          }}
        >
          <Translator path="threadHistory.thread.menu.rename" />
          <Pencil className="ml-auto" />
        </DropdownMenuItem>
        {onShare && (
          <DropdownMenuItem
            id="share-thread"
            onClick={(e) => {
              e.stopPropagation();
              onShare();
            }}
          >
            <Translator path="threadHistory.thread.menu.share" />
            <Share2 className="ml-auto" />
          </DropdownMenuItem>
        )}
        {moveToGroup && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger
              id="move-thread"
              onClick={(e) => e.stopPropagation()}
            >
              {t('threadHistory.thread.menu.moveToGroup', 'Move to group')}
              <FolderInput className="ml-auto h-4 w-4" />
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-h-80 max-w-[16rem] overflow-y-auto">
              {moveToGroup.groups.map((group) => {
                const isCurrent = group.id === moveToGroup.currentGroupId;
                return (
                  <DropdownMenuItem
                    key={group.id}
                    disabled={isCurrent}
                    onClick={(e) => {
                      e.stopPropagation();
                      moveToGroup.onMove(group.id);
                    }}
                  >
                    <span className="truncate">{group.name}</span>
                    {isCurrent ? <Check className="ml-auto h-4 w-4" /> : null}
                  </DropdownMenuItem>
                );
              })}
              {moveToGroup.groups.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem
                id="move-thread-new-group"
                onClick={(e) => {
                  e.stopPropagation();
                  moveToGroup.onNewGroup();
                }}
              >
                {t('threadHistory.groups.new', 'New group…')}
                <FolderPlus className="ml-auto h-4 w-4" />
              </DropdownMenuItem>
              {moveToGroup.currentGroupId && (
                <DropdownMenuItem
                  id="move-thread-ungroup"
                  onClick={(e) => {
                    e.stopPropagation();
                    moveToGroup.onMove(null);
                  }}
                >
                  {t(
                    'threadHistory.thread.menu.removeFromGroup',
                    'Remove from group'
                  )}
                  <FolderMinus className="ml-auto h-4 w-4" />
                </DropdownMenuItem>
              )}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        <DropdownMenuItem
          id="delete-thread"
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
          className="text-red-500 focus:text-red-500"
        >
          <Translator path="threadHistory.thread.menu.delete" />
          <Trash2 className="ml-auto" />
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
