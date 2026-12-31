"use client";

import { useState } from "react";
import { Download, FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  exportConversationAsPdf,
  exportConversationAsTxt,
} from "@/lib/export-conversation";
import type { Conversation } from "@/types/chat";

interface ExportMenuProps {
  conversation: Conversation | null;
  onExportError: (message: string) => void;
  disabled?: boolean;
}

export function ExportMenu({
  conversation,
  onExportError,
  disabled = false,
}: ExportMenuProps) {
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const canExport = Boolean(conversation && conversation.messages.length > 0);

  function handleExportTxt() {
    if (!conversation || !canExport) return;
    try {
      exportConversationAsTxt(conversation);
    } catch {
      onExportError("Could not export this conversation as a TXT file.");
    }
  }

  async function handleExportPdf() {
    if (!conversation || !canExport || isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      await exportConversationAsPdf(conversation);
    } catch {
      onExportError("Could not export this conversation as a PDF file.");
    } finally {
      setIsExportingPdf(false);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled || !canExport || isExportingPdf}
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Export conversation"
            title={
              canExport
                ? "Export conversation"
                : "Send a message before exporting"
            }
            className="size-11 text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100 md:size-8"
          />
        }
      >
        {isExportingPdf ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <Download className="size-4" />
        )}
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-52 p-1.5">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2 py-1 text-[11px] font-medium tracking-wider text-slate-500 uppercase dark:text-slate-400">
            Export Conversation
          </DropdownMenuLabel>
          <DropdownMenuSeparator className="my-1" />
          <DropdownMenuItem
            onClick={() => void handleExportPdf()}
            className="flex items-center gap-2 rounded-md px-2 py-2 text-sm"
          >
            <FileText className="size-4 text-blue-600 dark:text-blue-400" />
            <span>Export as PDF</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={handleExportTxt}
            className="flex items-center gap-2 rounded-md px-2 py-2 text-sm"
          >
            <FileText className="size-4 text-slate-500 dark:text-slate-400" />
            <span>Export as TXT</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
