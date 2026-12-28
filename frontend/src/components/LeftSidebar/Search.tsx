import _ from 'lodash';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { ChainlitContext } from '@chainlit/react-client';

import { Loader } from '@/components/Loader';
import { Search } from '@/components/icons/Search';
import { Button } from '@/components/ui/button';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command';
import { DialogTitle } from '@/components/ui/dialog';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from '@/components/ui/tooltip';
import { Translator } from 'components/i18n';

import { Kbd } from '../Kbd';
import {
  ChatMatch,
  ChatSearch,
  ChatTitle,
  Range,
  fetchChatTitles,
  markedParts
} from './chatSearch';

const RECENT_COUNT = 20;

function chatDate({ lastActivityAt, createdAt }: ChatTitle): Date | null {
  const date = new Date(lastActivityAt || createdAt || '');
  return Number.isNaN(date.getTime()) ? null : date;
}

function Marked({ text, ranges }: { text: string; ranges: Range[] }) {
  return (
    <>
      {markedParts(text, ranges).map((part, i) =>
        part.matched ? (
          <mark key={i} className="bg-transparent font-semibold text-primary">
            {part.text}
          </mark>
        ) : (
          part.text
        )
      )}
    </>
  );
}

export default function SearchChats() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [search, setSearch] = useState<ChatSearch>();
  const [failed, setFailed] = useState(false);
  const latestLoad = useRef(0);

  const apiClient = useContext(ChainlitContext);

  // Merlin (AST-587): the titles load once each time the dialog opens, and are ranked here while the
  // user types. When reopened, the previous titles are used until the new ones arrive.
  useEffect(() => {
    if (!open) return;
    const load = ++latestLoad.current;
    setFailed(false);
    fetchChatTitles(apiClient).then(
      (titles) => {
        if (load === latestLoad.current) setSearch(new ChatSearch(titles));
      },
      () => {
        if (load === latestLoad.current) setFailed(true);
      }
    );
  }, [open, apiClient]);

  const searching = searchQuery.trim() !== '';
  const matches = useMemo(
    () => (search && searching ? search.find(searchQuery) : []),
    [search, searching, searchQuery]
  );

  // Before anything is typed: the latest chats, by month
  const recentByMonth = useMemo(
    () =>
      _.groupBy(
        search?.recent(RECENT_COUNT) || [],
        (chat) =>
          chatDate(chat)?.toLocaleString('default', {
            month: 'long',
            year: 'numeric'
          }) || ''
      ),
    [search]
  );

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((open) => !open);
      }
    };

    document.addEventListener('keydown', down);
    return () => document.removeEventListener('keydown', down);
  }, []);

  const renderChat = (match: ChatMatch) => (
    <CommandItem
      className="cursor-pointer"
      key={match.chat.id}
      value={match.chat.id}
      onSelect={() => {
        setOpen(false);
        navigate(`/thread/${match.chat.id}`);
      }}
    >
      <div className="min-w-0 flex-1 break-words">
        <div className="line-clamp-2">
          {match.chat.name ? (
            <Marked text={match.chat.name} ranges={match.ranges} />
          ) : (
            'Untitled Conversation'
          )}
        </div>
        {match.details ? (
          <div className="line-clamp-2 text-xs text-muted-foreground">
            <Marked {...match.details} />
          </div>
        ) : null}
      </div>
      {searching ? (
        <span className="ml-2 shrink-0 text-xs text-muted-foreground">
          {chatDate(match.chat)?.toLocaleDateString()}
        </span>
      ) : null}
    </CommandItem>
  );

  return (
    <>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              id="search-chats-button"
              onClick={() => setOpen(!open)}
              size="icon"
              variant="ghost"
              className="text-muted-foreground hover:text-muted-foreground"
            >
              <Search className="!size-5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <div className="flex flex-col items-center">
              <Translator path="threadHistory.sidebar.filters.search" />
              <Kbd>Cmd+k</Kbd>
            </div>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <CommandDialog open={open} onOpenChange={setOpen} shouldFilter={false}>
        <DialogTitle className="sr-only">
          {t('threadHistory.sidebar.filters.search')}
        </DialogTitle>
        <CommandInput
          placeholder={t('threadHistory.sidebar.filters.placeholder')}
          value={searchQuery}
          onValueChange={setSearchQuery}
        />
        <CommandList className="h-[300px] overflow-y-auto">
          {!search ? (
            <CommandEmpty className="p-4 flex items-center justify-center">
              {failed ? (
                'Could not load your chats. Close the search and try again.'
              ) : (
                <Loader />
              )}
            </CommandEmpty>
          ) : searching && matches.length ? (
            <CommandGroup>{matches.map(renderChat)}</CommandGroup>
          ) : !searching && Object.keys(recentByMonth).length ? (
            Object.entries(recentByMonth).map(([month, chats]) => (
              <CommandGroup key={month} heading={month}>
                {chats.map((chat) => renderChat({ chat, ranges: [] }))}
              </CommandGroup>
            ))
          ) : (
            <CommandEmpty>
              <Translator path="threadHistory.sidebar.empty" />
            </CommandEmpty>
          )}
        </CommandList>
      </CommandDialog>
    </>
  );
}
