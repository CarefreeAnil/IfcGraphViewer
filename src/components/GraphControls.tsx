import { motion } from 'framer-motion';
import { Search, Filter, Box, Layers, Building, Hash, Link2, ChevronDown, ChevronLeft, ChevronRight, Download, Gauge, X } from 'lucide-react';
import { NodeType, GraphNode } from '@/types/graph';
import { useEffect, useRef, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { getLoDDescription } from '@/lib/lodDescriptions';

interface GraphControlsProps {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  searchExpanded: boolean;
  onSearchExpandedChange: (expanded: boolean) => void;
  searchMatchCount?: number;
  activeSearchMatch?: number;
  onSearchNavigate?: (direction: 1 | -1) => void;
  highlightedTypes: NodeType[];
  onTypeToggle: (type: NodeType) => void;
  selectedNode?: GraphNode | null;
  graphLoD?: 1 | 2 | 3 | 4 | 5;
  onLoDChange?: (lod: 1 | 2 | 3 | 4 | 5) => void;
  includeAuxiliaryLayer?: boolean;
  onIncludeAuxiliaryToggle?: (value: boolean) => void;
  onExport?: (format: 'json' | 'csv-nodes' | 'csv-edges' | 'step' | 'png') => void;
  relationshipFilters?: {
    showContainment: boolean;
    showAggregation: boolean;
    showProperties: boolean;
    showAuxiliary: boolean;
    showConnects: boolean;
    showAssociates: boolean;
    showSpaceBoundary: boolean;
  };
  onRelationshipFilterChange?: (filter: 'containment' | 'aggregation' | 'properties' | 'auxiliary' | 'connects' | 'associates' | 'spaceBoundary', value: boolean) => void;
  fullscreenTargetRef?: React.RefObject<HTMLElement>;
}

const TYPE_FILTERS: { type: NodeType; label: string; icon: React.ReactNode; color: string }[] = [
  { type: 'building',     label: 'Building',  icon: <Building className="w-3.5 h-3.5" />, color: 'bg-node-building' },
  { type: 'space',        label: 'Space',     icon: <Layers className="w-3.5 h-3.5" />,   color: 'bg-node-space' },
  { type: 'element',      label: 'Element',   icon: <Box className="w-3.5 h-3.5" />,      color: 'bg-node-element' },
  { type: 'property',     label: 'Property',  icon: <Hash className="w-3.5 h-3.5" />,     color: 'bg-node-property' },
  { type: 'relationship', label: 'Relation',  icon: <Link2 className="w-3.5 h-3.5" />,    color: 'bg-node-relationship' },
];

// Relationship filter metadata — colors mirror getRelationshipColor() in GraphVisualization.tsx
type RelFilterKey = 'containment' | 'aggregation' | 'connects' | 'properties' | 'associates' | 'spaceBoundary' | 'auxiliary';

const REL_FILTER_META: { key: RelFilterKey; label: string; color: string; description: string }[] = [
  { key: 'containment',   label: 'Containment',    color: '#a78bfa', description: 'IfcRelContainedInSpatialStructure' },
  { key: 'aggregation',   label: 'Aggregation',    color: '#22d3ee', description: 'IfcRelAggregates / Decomposes' },
  { key: 'connects',      label: 'Connects',       color: '#f472b6', description: 'IfcRelConnects* · openings & ports' },
  { key: 'properties',    label: 'Properties',     color: '#4ade80', description: 'IfcRelDefinesByProperties/Type' },
  { key: 'associates',    label: 'Associates',     color: '#fb923c', description: 'Materials · classification' },
  { key: 'spaceBoundary', label: 'Space Boundary', color: '#6b7280', description: 'IfcRelSpaceBoundary*' },
  // 'auxiliary' intentionally omitted — geometric node visibility is controlled by the Auxiliary Layer toggle below
];

export function GraphControls({
  searchQuery,
  onSearchChange,
  searchExpanded,
  onSearchExpandedChange,
  searchMatchCount = 0,
  activeSearchMatch = -1,
  onSearchNavigate,
  highlightedTypes,
  onTypeToggle,
  selectedNode,
  graphLoD = 2,
  onLoDChange,
  includeAuxiliaryLayer = false,
  onIncludeAuxiliaryToggle,
  onExport,
  relationshipFilters = {
    showContainment: false,
    showAggregation: false,
    showProperties: false,
    showAuxiliary: false,
    showConnects: false,
    showAssociates: false,
    showSpaceBoundary: false,
  },
  onRelationshipFilterChange,
  fullscreenTargetRef,
}: GraphControlsProps) {
  const [showFilterDrawer, setShowFilterDrawer] = useState(false);
  const [showLoDMenu, setShowLoDMenu] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const mobileSearchInputRef = useRef<HTMLInputElement>(null);
  const desktopSearchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchExpanded) {
      const desktopViewport = window.matchMedia('(min-width: 1024px)').matches;
      (desktopViewport ? desktopSearchInputRef.current : mobileSearchInputRef.current)?.focus();
    }
  }, [searchExpanded]);

  useEffect(() => {
    const onFullscreenChange = () => {
      const fullscreenTarget = fullscreenTargetRef?.current;
      setIsFullscreen(!!fullscreenTarget && document.fullscreenElement === fullscreenTarget);
      // Close floating menus when fullscreen mode toggles
      setShowLoDMenu(false);
      setShowExportMenu(false);
    };

    onFullscreenChange();
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, [fullscreenTargetRef]);

  // Count active filters for badge
  const activeRelFilters = Object.values(relationshipFilters).filter(Boolean).length;
  const activeFilterCount = highlightedTypes.length + activeRelFilters;

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && onSearchNavigate) {
      event.preventDefault();
      onSearchNavigate(event.shiftKey ? -1 : 1);
    }
  };

  const searchNavigation = onSearchNavigate && searchQuery.trim() ? (
    <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-border bg-card/95 px-1">
      <span className="px-1 text-[10px] tabular-nums text-muted-foreground" aria-live="polite">
        {searchMatchCount > 0 ? `${activeSearchMatch + 1}/${searchMatchCount}` : '0/0'}
      </span>
      <button
        type="button"
        onClick={() => onSearchNavigate(-1)}
        disabled={searchMatchCount === 0}
        className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
        title="Previous search match"
        aria-label="Previous search match"
      >
        <ChevronLeft className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => onSearchNavigate(1)}
        disabled={searchMatchCount === 0}
        className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
        title="Next search match"
        aria-label="Next search match"
      >
        <ChevronRight className="h-3.5 w-3.5" />
      </button>
    </div>
  ) : null;

  const getLoDLabel = (lod: 1 | 2 | 3 | 4 | 5): string => {
    const labels = {
      1: 'LoD1: Utility',
      2: 'LoD2: Least (Uni)',
      3: 'LoD3: Essential (Bi)',
      4: 'LoD4: Core',
      5: 'LoD5: Full Detail',
    };
    return labels[lod];
  };

  const getRelFilterValue = (key: RelFilterKey): boolean => {
    const map: Record<RelFilterKey, boolean> = {
      containment:   relationshipFilters.showContainment,
      aggregation:   relationshipFilters.showAggregation,
      connects:      relationshipFilters.showConnects,
      properties:    relationshipFilters.showProperties,
      associates:    relationshipFilters.showAssociates,
      spaceBoundary: relationshipFilters.showSpaceBoundary,
      auxiliary:     relationshipFilters.showAuxiliary,
    };
    return map[key];
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: -20 }}
      animate={{ opacity: 1, y: 0 }}
      className="pointer-events-none absolute left-2 right-2 top-2 z-[100] flex flex-col gap-2 lg:left-4 lg:right-60 lg:top-4 lg:gap-3"
    >
      {/* Top Bar: Search, LoD, Export, Filter Button */}
      <div className="pointer-events-auto w-full pb-1">
        <div className="flex items-center gap-1 lg:hidden">
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => onSearchExpandedChange(!searchExpanded)}
            aria-label="Search nodes"
            aria-pressed={searchExpanded}
            title={searchExpanded ? 'Close search' : 'Search nodes'}
            className={`h-11 w-11 shrink-0 bg-card/95 ${searchExpanded ? 'border-primary text-primary' : ''}`}
          >
            <Search className="h-4 w-4" />
          </Button>

          {onLoDChange && (
            <div className="relative">
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => {
                  setShowLoDMenu((open) => !open);
                  setShowExportMenu(false);
                }}
                aria-label={`Level of detail: ${getLoDLabel(graphLoD)}`}
                title={`Level of detail: ${getLoDLabel(graphLoD)}`}
                className="relative h-11 w-11 bg-card/95"
              >
                <Gauge className="h-4 w-4" />
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-bold text-primary-foreground">
                  {graphLoD}
                </span>
              </Button>
              {showLoDMenu && (
                <div className="absolute left-0 top-full z-[80] mt-2 w-56 rounded-md border bg-popover p-1 text-popover-foreground shadow-md">
                  <p className="px-2 py-1.5 text-sm font-semibold">Level of detail</p>
                  {[4, 3, 2, 1].map((lod) => (
                    <button
                      key={lod}
                      type="button"
                      onClick={() => {
                        onLoDChange(lod as 1 | 2 | 3 | 4 | 5);
                        setShowLoDMenu(false);
                      }}
                      className={`w-full rounded-sm px-2 py-2 text-left text-sm hover:bg-accent ${
                        graphLoD === lod ? 'font-semibold text-primary' : ''
                      }`}
                    >
                      {getLoDLabel(lod as 1 | 2 | 3 | 4 | 5)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {onExport && (
            <div className="relative">
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => {
                  setShowExportMenu((open) => !open);
                  setShowLoDMenu(false);
                }}
                aria-label="Export graph"
                title="Export graph"
                className="h-11 w-11 bg-card/95"
              >
                <Download className="h-4 w-4" />
              </Button>
              {showExportMenu && (
                <div className="absolute left-0 top-full z-[80] mt-2 w-56 rounded-md border bg-popover p-1 text-popover-foreground shadow-md">
                  <p className="px-2 py-1.5 text-sm font-semibold">Export format</p>
                  {([
                    ['json', 'Export as JSON'],
                    ['csv-nodes', 'Export Nodes as CSV'],
                    ['csv-edges', 'Export Edges as CSV'],
                    ['png', 'Export Graph as PNG'],
                  ] as const).map(([format, label]) => (
                    <button
                      key={format}
                      type="button"
                      onClick={() => {
                        onExport(format);
                        setShowExportMenu(false);
                      }}
                      className="w-full rounded-sm px-2 py-2 text-left text-sm hover:bg-accent"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => setShowFilterDrawer((open) => !open)}
            aria-label={`Filters${activeFilterCount > 0 ? `, ${activeFilterCount} active` : ''}`}
            title="Filters"
            className="relative h-11 w-11 bg-card/95"
          >
            <Filter className="h-4 w-4" />
            {activeFilterCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-bold text-primary-foreground">
                {activeFilterCount}
              </span>
            )}
          </Button>
        </div>

        {searchExpanded && (
          <div className="mt-2 flex items-center gap-1 rounded-md border border-border bg-card/95 p-1 lg:hidden">
            <Search className="ml-1 h-4 w-4 shrink-0 text-muted-foreground" />
            <input
              ref={mobileSearchInputRef}
              type="text"
              aria-label="Search nodes"
              placeholder="Search nodes..."
              value={searchQuery}
              onChange={(event) => onSearchChange(event.target.value)}
              onKeyDown={handleSearchKeyDown}
              className="min-w-0 flex-1 bg-transparent px-1 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            {searchNavigation}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => onSearchExpandedChange(false)}
              aria-label="Close search"
              title="Close search"
              className="h-9 w-9 shrink-0"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        )}

        <div className="hidden flex-wrap items-center gap-2 [&>*]:shrink-0 lg:flex lg:min-w-max lg:flex-nowrap">
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => onSearchExpandedChange(!searchExpanded)}
            aria-label="Search nodes"
            aria-pressed={searchExpanded}
            title={searchExpanded ? 'Close search' : 'Search nodes'}
            className={`h-11 w-11 shrink-0 bg-card/95 ${searchExpanded ? 'border-primary text-primary' : ''}`}
          >
            <Search className="h-4 w-4" />
          </Button>
          {searchExpanded && (
            <div className="flex items-center gap-1 rounded-md border border-border bg-card/95 p-1">
              <input
                ref={desktopSearchInputRef}
                type="text"
                aria-label="Search nodes"
                placeholder="Search nodes..."
                value={searchQuery}
                onChange={(event) => onSearchChange(event.target.value)}
                onKeyDown={handleSearchKeyDown}
                className="w-40 bg-transparent px-1 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none sm:w-56"
              />
              {searchNavigation}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onSearchExpandedChange(false)}
                aria-label="Close search"
                title="Close search"
                className="h-9 w-9 shrink-0"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>

        {/* LoD Control */}
        {onLoDChange && !isFullscreen && (
          <TooltipProvider>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label={`Level of detail: ${getLoDLabel(graphLoD)}`}
                  title={`Level of detail: ${getLoDLabel(graphLoD)}`}
                  className="relative h-11 w-11 bg-card/95"
                >
                  <Gauge className="h-4 w-4" />
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-bold text-primary-foreground">
                    {graphLoD}
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-56">
                <DropdownMenuLabel className="text-xs">LoD Level</DropdownMenuLabel>
                <DropdownMenuSeparator />

                {/* LoD4: Core Graph */}
                <div className="px-1 py-1 mb-0.5">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <div
                        onClick={() => onLoDChange(4)}
                        className="px-2 py-1 rounded-md cursor-pointer hover:bg-muted/50 transition-colors flex items-start justify-between group"
                      >
                        <span className={graphLoD === 4 ? 'font-bold text-foreground text-xs' : 'text-foreground/90 text-xs'}>
                          LoD4: Core
                        </span>
                        <span className="text-xs text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity">▶</span>
                      </div>
                    </TooltipTrigger>
                    <TooltipContent side="right" className="w-48 p-2">
                      <div className="space-y-1">
                        <div>
                          <p className="font-semibold text-xs">{getLoDDescription(4).name}</p>
                          <p className="text-xs text-muted-foreground">{getLoDDescription(4).description}</p>
                        </div>
                        <div className="pt-1 border-t border-muted-foreground/20">
                          <p className="text-xs font-medium mb-0.5">Use Case:</p>
                          <p className="text-xs text-muted-foreground">{getLoDDescription(4).useCase}</p>
                        </div>
                        <div>
                          <p className="text-xs font-medium mb-0.5">Reduction: <span className="text-primary">{getLoDDescription(4).nodeReductionEstimate}</span></p>
                          <p className="text-xs text-muted-foreground">of geometry filtered</p>
                        </div>
                      </div>
                    </TooltipContent>
                  </Tooltip>
                </div>

                {/* LoD3: Essential Graph */}
                <div className="px-1 py-1 mb-0.5">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <div
                        onClick={() => onLoDChange(3)}
                        className="px-2 py-1 rounded-md cursor-pointer hover:bg-muted/50 transition-colors flex items-start justify-between group"
                      >
                        <span className={graphLoD === 3 ? 'font-bold text-foreground text-xs' : 'text-foreground/90 text-xs'}>
                          LoD3: Essential
                        </span>
                        <span className="text-xs text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity">▶</span>
                      </div>
                    </TooltipTrigger>
                    <TooltipContent side="right" className="w-48 p-2">
                      <div className="space-y-1">
                        <div>
                          <p className="font-semibold text-xs">{getLoDDescription(3).name}</p>
                          <p className="text-xs text-muted-foreground">{getLoDDescription(3).description}</p>
                        </div>
                        <div className="pt-1 border-t border-muted-foreground/20">
                          <p className="text-xs font-medium mb-0.5">Use Case:</p>
                          <p className="text-xs text-muted-foreground">{getLoDDescription(3).useCase}</p>
                        </div>
                        <div>
                          <p className="text-xs font-medium mb-0.5">Reduction: <span className="text-primary">{getLoDDescription(3).nodeReductionEstimate}</span></p>
                          <p className="text-xs text-muted-foreground">of non-essential filtered</p>
                        </div>
                      </div>
                    </TooltipContent>
                  </Tooltip>
                </div>

                {/* LoD2: Least Graph */}
                <div className="px-1 py-1 mb-0.5">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <div
                        onClick={() => onLoDChange(2)}
                        className="px-2 py-1 rounded-md cursor-pointer hover:bg-muted/50 transition-colors flex items-start justify-between group"
                      >
                        <span className={graphLoD === 2 ? 'font-bold text-foreground text-xs' : 'text-foreground/90 text-xs'}>
                          LoD2: Least
                        </span>
                        <span className="text-xs text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity">▶</span>
                      </div>
                    </TooltipTrigger>
                    <TooltipContent side="right" className="w-48 p-2">
                      <div className="space-y-1">
                        <div>
                          <p className="font-semibold text-xs">{getLoDDescription(2).name}</p>
                          <p className="text-xs text-muted-foreground">{getLoDDescription(2).description}</p>
                        </div>
                        <div className="pt-1 border-t border-muted-foreground/20">
                          <p className="text-xs font-medium mb-0.5">Use Case:</p>
                          <p className="text-xs text-muted-foreground">{getLoDDescription(2).useCase}</p>
                        </div>
                        <div>
                          <p className="text-xs font-medium mb-0.5">Reduction: <span className="text-primary">{getLoDDescription(2).nodeReductionEstimate}</span></p>
                          <p className="text-xs text-muted-foreground">of non-core filtered</p>
                        </div>
                      </div>
                    </TooltipContent>
                  </Tooltip>
                </div>

                {/* LoD1: Utility */}
                <div className="px-1 py-1">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <div
                        onClick={() => onLoDChange(1)}
                        className="px-2 py-1 rounded-md cursor-pointer hover:bg-muted/50 transition-colors flex items-start justify-between group"
                      >
                        <span className={graphLoD === 1 ? 'font-bold text-foreground text-xs' : 'text-foreground/90 text-xs'}>
                          LoD1: Utility
                        </span>
                        <span className="text-xs text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity">▶</span>
                      </div>
                    </TooltipTrigger>
                    <TooltipContent side="right" className="w-48 p-2">
                      <div className="space-y-1">
                        <div>
                          <p className="font-semibold text-xs">{getLoDDescription(1).name}</p>
                          <p className="text-xs text-muted-foreground">{getLoDDescription(1).description}</p>
                        </div>
                        <div className="pt-1 border-t border-muted-foreground/20">
                          <p className="text-xs font-medium mb-0.5">Use Case:</p>
                          <p className="text-xs text-muted-foreground">{getLoDDescription(1).useCase}</p>
                        </div>
                        <div>
                          <p className="text-xs font-medium mb-0.5">Reduction: <span className="text-primary">{getLoDDescription(1).nodeReductionEstimate}</span></p>
                          <p className="text-xs text-muted-foreground">of non-spatial filtered</p>
                        </div>
                      </div>
                    </TooltipContent>
                  </Tooltip>
                </div>
              </DropdownMenuContent>
            </DropdownMenu>
          </TooltipProvider>
        )}

        {onLoDChange && isFullscreen && (
          <div className="relative">
            <Button
              variant="outline"
              size="icon"
              onClick={() => {
                setShowLoDMenu(v => !v);
                setShowExportMenu(false);
              }}
              aria-label={`Level of detail: ${getLoDLabel(graphLoD)}`}
              title={`Level of detail: ${getLoDLabel(graphLoD)}`}
              className="relative h-11 w-11 bg-card/95"
            >
              <Gauge className="h-4 w-4" />
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-bold text-primary-foreground">
                {graphLoD}
              </span>
            </Button>
            {showLoDMenu && (
              <div className="absolute top-full left-0 mt-1 w-56 rounded-md border bg-popover p-1 text-popover-foreground shadow-md z-[80]">
                <div className="px-2 py-1.5 text-sm font-semibold">LoD Level</div>
                <div className="h-px bg-muted my-1" />
                {[4, 3, 2, 1].map((lod) => (
                  <button
                    key={lod}
                    onClick={() => {
                      onLoDChange(lod as 1 | 2 | 3 | 4 | 5);
                      setShowLoDMenu(false);
                    }}
                    className="w-full text-left rounded-sm px-2 py-1.5 text-sm hover:bg-accent"
                  >
                    <span className={graphLoD === lod ? 'font-bold' : ''}>{getLoDLabel(lod as 1 | 2 | 3 | 4 | 5)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Export Menu */}
        {onExport && !isFullscreen && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                aria-label="Export graph"
                title="Export graph"
                className="h-11 w-11 bg-card/95"
              >
                <Download className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuLabel>Export Format</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => onExport('json')}>Export as JSON</DropdownMenuItem>
              <DropdownMenuItem onClick={() => onExport('csv-nodes')}>Export Nodes as CSV</DropdownMenuItem>
              <DropdownMenuItem onClick={() => onExport('csv-edges')}>Export Edges as CSV</DropdownMenuItem>
              <DropdownMenuItem onClick={() => onExport('png')}>Export Graph as PNG</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {onExport && isFullscreen && (
          <div className="relative">
            <Button
              variant="outline"
              size="icon"
              onClick={() => {
                setShowExportMenu(v => !v);
                setShowLoDMenu(false);
              }}
              aria-label="Export graph"
              title="Export graph"
              className="h-11 w-11 bg-card/95"
            >
              <Download className="h-4 w-4" />
            </Button>
            {showExportMenu && (
              <div className="absolute top-full left-0 mt-1 w-56 rounded-md border bg-popover p-1 text-popover-foreground shadow-md z-[80]">
                <div className="px-2 py-1.5 text-sm font-semibold">Export Format</div>
                <div className="h-px bg-muted my-1" />
                <button onClick={() => { onExport('json'); setShowExportMenu(false); }} className="w-full text-left rounded-sm px-2 py-1.5 text-sm hover:bg-accent">Export as JSON</button>
                <button onClick={() => { onExport('csv-nodes'); setShowExportMenu(false); }} className="w-full text-left rounded-sm px-2 py-1.5 text-sm hover:bg-accent">Export Nodes as CSV</button>
                <button onClick={() => { onExport('csv-edges'); setShowExportMenu(false); }} className="w-full text-left rounded-sm px-2 py-1.5 text-sm hover:bg-accent">Export Edges as CSV</button>
                <button onClick={() => { onExport('png'); setShowExportMenu(false); }} className="w-full text-left rounded-sm px-2 py-1.5 text-sm hover:bg-accent">Export Graph as PNG</button>
              </div>
            )}
          </div>
        )}

        {/* Filter Button with active count badge */}
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                onClick={() => setShowFilterDrawer(!showFilterDrawer)}
                aria-label={`Filters${activeFilterCount > 0 ? `, ${activeFilterCount} active` : ''}`}
                title="Filters"
                className="relative h-11 w-11 bg-card/95"
              >
                <Filter className="h-4 w-4" />
                {activeFilterCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-0.5 rounded-full bg-primary text-primary-foreground text-[9px] font-bold flex items-center justify-center">
                    {activeFilterCount}
                  </span>
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {activeFilterCount > 0 ? `${activeFilterCount} active filter${activeFilterCount > 1 ? 's' : ''}` : 'Open filter panel'}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
        </div>
      </div>

      {/* Unified Filter Panel */}
      {showFilterDrawer && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          className="pointer-events-auto absolute left-0 top-full z-50 mt-3 w-[min(340px,calc(100%_-_2rem))] max-w-full rounded-md border border-border bg-card shadow-sm max-sm:fixed max-sm:inset-x-2 max-sm:bottom-20 max-sm:top-auto max-sm:mt-0 max-sm:w-auto max-sm:max-h-[70vh] max-sm:overflow-y-auto"
        >
          {/* Panel Header */}
          <div className="flex items-center justify-between px-3 py-2.5 border-b border-border">
            <h3 className="text-xs font-semibold text-foreground">Filters</h3>
            {activeFilterCount > 0 && (
              <span className="text-[10px] text-muted-foreground">
                {activeFilterCount} active
              </span>
            )}
            <button
              onClick={() => setShowFilterDrawer(false)}
              className="ml-auto text-muted-foreground hover:text-foreground transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="p-3 space-y-4">
            {/* ── Node Types ── */}
            <div className="space-y-1.5">
              <p className="text-[9px] font-semibold text-muted-foreground uppercase tracking-wider">
                Node Type Highlight
              </p>
              <div className="flex flex-wrap gap-1.5">
                {TYPE_FILTERS.map(({ type, label, icon, color }) => {
                  const isActive = highlightedTypes.length === 0 || highlightedTypes.includes(type);
                  return (
                    <button
                      key={type}
                      onClick={() => onTypeToggle(type)}
                      className={`
                        flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-all
                        ${isActive
                          ? `${color} text-background`
                          : 'bg-muted text-muted-foreground hover:bg-muted/80'
                        }
                      `}
                    >
                      {icon}
                      {label}
                    </button>
                  );
                })}
              </div>
              {highlightedTypes.length > 0 && (
                <p className="text-[9px] text-muted-foreground">
                  Dimming all other node types. Click an active type to remove it.
                </p>
              )}
            </div>

            {/* ── Edge / Relationship Isolation ── */}
            {onRelationshipFilterChange && (
              <div className="space-y-1.5 border-t border-border pt-3">
                <p className="text-[9px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Isolate Edge Types
                </p>
                {activeRelFilters === 0 && (
                  <p className="text-[9px] text-muted-foreground">
                    All edges visible. Check a type to isolate it.
                  </p>
                )}
                <div className="space-y-1">
                  {REL_FILTER_META.map(({ key, label, color, description }) => (
                    <label key={key} className="flex items-center gap-2 cursor-pointer group py-0.5">
                      <input
                        type="checkbox"
                        checked={getRelFilterValue(key)}
                        onChange={(e) => onRelationshipFilterChange(key, e.target.checked)}
                        className="rounded border-border accent-primary"
                      />
                      <div
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: color }}
                      />
                      <span className="text-[11px] text-foreground font-medium w-[84px] shrink-0">
                        {label}
                      </span>
                      <span className="text-[9px] text-muted-foreground truncate">
                        {description}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </motion.div>
  );
}
