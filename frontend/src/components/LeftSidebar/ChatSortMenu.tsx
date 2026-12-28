// Merlin (AST-585): choose how the sidebar orders chats.
import { ArrowUpDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useRecoilState, useRecoilValue } from 'recoil';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from '@/components/ui/tooltip';

import { ChatSort, chatGroupsState, chatSortState } from './chatOrganization';

export default function ChatSortMenu() {
  const { t } = useTranslation();
  const [sort, setSort] = useRecoilState(chatSortState);
  const groups = useRecoilValue(chatGroupsState);

  // Groups load only from a server with the chat-groups API; without it there is nothing to sort by.
  if (!groups) return null;

  const labels: Record<ChatSort, string> = {
    activity: t('threadHistory.sidebar.sort.activity', 'Recent activity'),
    created: t('threadHistory.sidebar.sort.created', 'Date created'),
    name: t('threadHistory.sidebar.sort.name', 'Name (A–Z)')
  };
  const title = t('threadHistory.sidebar.sort.title', 'Sort chats');

  return (
    <DropdownMenu>
      <TooltipProvider delayDuration={300}>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button
                id="sort-chats-button"
                variant="ghost"
                size="icon"
                className="text-muted-foreground hover:text-muted-foreground"
                aria-label={title}
              >
                <ArrowUpDown className="!size-5" />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>
            <p>{title}</p>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuLabel>{title}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={sort}
          onValueChange={(value) => setSort(value as ChatSort)}
        >
          {(Object.keys(labels) as ChatSort[]).map((key) => (
            <DropdownMenuRadioItem
              key={key}
              value={key}
              id={`sort-chats-${key}`}
            >
              {labels[key]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
