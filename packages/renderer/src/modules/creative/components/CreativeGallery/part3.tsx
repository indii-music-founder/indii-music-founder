// Part 3 of 3 of CreativeGallery.tsx, split by scripts/codemods/split-module.mjs.
// Import it through CreativeGallery, not directly.
import React, { useState, useRef, useMemo, useCallback, useEffect } from 'react';
import { useStore } from '@/core/store';
import { useShallow } from 'zustand/react/shallow';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Image as ImageIcon, Upload } from 'lucide-react';
import { useToast } from '@/core/context/ToastContext';
import { ActionableEmptyState } from '@/components/shared/ActionableEmptyState';
import { projectBucketMatches } from '@/core/constants';
import type { HistoryItem } from '@/core/store';
import type { CreativeGalleryProps } from '@/modules/creative/components/CreativeGallery/part1';
import { GalleryItem } from '@/modules/creative/components/CreativeGallery/part2';

export default function CreativeGallery({ compact = false, onSelect, className = '', searchQuery = '', onClearSearch }: CreativeGalleryProps) {
    // ⚡ Bolt Optimization: Use useShallow to prevent re-renders on unrelated store updates
    const {
        generatedHistory, removeItemFromProject, uploadedImages, addUploadedImage, removeUploadedImage,
        uploadedAudio, addUploadedAudio, removeUploadedAudio, currentProjectId, generationMode,
        setVideoInput, setSelectedItem, addCharacterReference, setPrompt, setViewMode,
        playTrack, currentTrack, isPlaying, pauseTrack, resumeTrack,
        pinToClipboard, sendToModule, sendToStage, isHistoryInitialized, historySyncError, openImage,
        isRightPanelOpen, toggleRightPanel
    } = useStore(useShallow(state => ({
        generatedHistory: state.generatedHistory,
        removeItemFromProject: state.removeItemFromProject,
        uploadedImages: state.uploadedImages,
        addUploadedImage: state.addUploadedImage,
        removeUploadedImage: state.removeUploadedImage,
        uploadedAudio: state.uploadedAudio,
        addUploadedAudio: state.addUploadedAudio,
        removeUploadedAudio: state.removeUploadedAudio,
        currentProjectId: state.currentProjectId,
        generationMode: state.generationMode,
        setVideoInput: state.setVideoInput,
        selectedItem: state.selectedItem,
        setSelectedItem: state.setSelectedItem,
        addCharacterReference: state.addCharacterReference,
        setPrompt: state.setCreativePrompt,
        setViewMode: state.setViewMode,
        isRightPanelOpen: state.isRightPanelOpen,
        toggleRightPanel: state.toggleRightPanel,
        playTrack: state.playTrack,
        stopTrack: state.stopTrack,
        currentTrack: state.currentTrack,
        isPlaying: state.isPlaying,
        pauseTrack: state.pauseTrack,
        resumeTrack: state.resumeTrack,
        pinToClipboard: state.pinToClipboard,
        sendToModule: state.sendToModule,
        sendToStage: state.sendToStage,
        isHistoryInitialized: state.isHistoryInitialized,
        historySyncError: state.historySyncError,
        openImage: state.openImage
    })));
    const fileInputRef = useRef<HTMLInputElement>(null);
    const toast = useToast();

    // Open an image in the non-destructive layer editor (C1.3). The editor
    // resolves gs:// sources itself; pass the raw URL and let it load.
    const openInLayerEditor = useCallback((item: HistoryItem) => {
        if (item.type !== 'image' || !item.url) return;
        openImage(item.url, currentProjectId ?? 'project_default');
        toast.success('Opened in Layer Editor.');
    }, [openImage, currentProjectId, toast]);

    // ⚡ Bolt Optimization: Stable callback reference for onSelect to prevent re-renders when parent passes new arrow function
    const onSelectRef = useRef(onSelect);
    useEffect(() => {
        onSelectRef.current = onSelect;
    });

    const handleSelect = useCallback((item: HistoryItem) => {
        if (onSelectRef.current) {
            onSelectRef.current(item);
        } else {
            setSelectedItem(item);
            setViewMode('editor');
        }
    }, [setSelectedItem, setViewMode]);

    // Combine all items and sort by timestamp (newest first)
    // ⚡ Bolt Optimization: Memoize allItems and compute filtered arrays inside the callback
    const allItems = useMemo(() => {
        // ISSUE-1395 (audit): the lists are org-scoped from the subscription —
        // the gallery used to render every project's assets. Scope to the
        // active project bucket (default-era sentinels share one bucket).
        const inProject = (item: HistoryItem) =>
            !currentProjectId || projectBucketMatches(item.projectId, currentProjectId);

        const filteredUploadedImages = (searchQuery
            ? uploadedImages?.filter(item => item.prompt?.toLowerCase().includes(searchQuery.toLowerCase()))
            : uploadedImages) || [];

        const filteredUploadedAudio = (searchQuery
            ? uploadedAudio?.filter(item => item.prompt?.toLowerCase().includes(searchQuery.toLowerCase()))
            : uploadedAudio) || [];

        const filteredGenerated = (searchQuery
            ? generatedHistory?.filter(item => item.prompt?.toLowerCase().includes(searchQuery.toLowerCase()))
            : generatedHistory) || [];

        return [...filteredUploadedImages, ...filteredUploadedAudio, ...filteredGenerated]
            .filter(inProject)
            .sort((a, b) => b.timestamp - a.timestamp);
    }, [uploadedImages, uploadedAudio, generatedHistory, searchQuery, currentProjectId]);

    // ISSUE-922: uploads are validated up front, each file's read AND durable
    // persistence are awaited, and the toast reports real per-file outcomes —
    // never a blanket success before anything actually saved.
    const handleFileUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files;
        if (!files || files.length === 0) return;
        // Reset so re-selecting the same file after a failure fires again.
        e.target.value = '';

        const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // data-URI storage — keep renderer memory bounded
        let succeeded = 0;
        let failed = 0;
        const skipped: string[] = [];

        const readAsDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Empty read result')));
            reader.onerror = () => reject(reader.error ?? new Error('File read failed'));
            reader.readAsDataURL(file);
        });

        for (const file of Array.from(files)) {
            const isVideo = file.type.startsWith('video/');
            const isAudio = file.type.startsWith('audio/');
            const isImage = file.type.startsWith('image/');

            if (!isVideo && !isAudio && !isImage) {
                skipped.push(`${file.name} (unsupported type)`);
                continue;
            }
            if (file.size > MAX_UPLOAD_BYTES) {
                skipped.push(`${file.name} (over ${MAX_UPLOAD_BYTES / 1024 / 1024}MB limit)`);
                continue;
            }

            try {
                const dataUrl = await readAsDataUrl(file);
                const newItem: HistoryItem = {
                    id: crypto.randomUUID(),
                    type: isAudio ? 'music' : (isVideo ? 'video' : 'image'),
                    url: dataUrl,
                    prompt: file.name,
                    timestamp: Date.now(),
                    projectId: currentProjectId,
                    origin: 'uploaded'
                };
                const persisted = isAudio ? await addUploadedAudio(newItem) : await addUploadedImage(newItem);
                if (persisted) { succeeded++; } else { failed++; }
            } catch {
                failed++;
            }
        }

        if (succeeded > 0) toast.success(`${succeeded} asset(s) uploaded.`);
        if (failed > 0) toast.error(`${failed} asset(s) failed to save — they may not survive a reload. Try again.`);
        if (skipped.length > 0) toast.error(`Skipped: ${skipped.join(', ')}`);
    }, [addUploadedAudio, addUploadedImage, currentProjectId, toast]);

    const isEmpty = allItems.length === 0;

    // --- Virtualization Logic ---
    const parentRef = useRef<HTMLDivElement>(null);
    const [columns, setColumns] = useState(compact ? 2 : 4);

    useEffect(() => {
        if (!parentRef.current) return;
        const observer = new ResizeObserver((entries) => {
            const width = entries[0]!.contentRect.width;
            if (compact) {
                setColumns(2);
            } else {
                setColumns(width >= 1024 ? 4 : width >= 768 ? 3 : 2);
            }
        });
        observer.observe(parentRef.current);
        return () => observer.disconnect();
    }, [compact]);

    const rowCount = Math.ceil(allItems.length / columns);

    // eslint-disable-next-line react-hooks/incompatible-library
    const rowVirtualizer = useVirtualizer({
        count: rowCount,
        getScrollElement: () => parentRef.current,
        estimateSize: () => 200, // Will be dynamically measured after first render
        overscan: 2,
    });

    // ⚡ Bolt Optimization: Stable delete handler
    const _handleDelete = useCallback((id: string, type: 'image' | 'video' | 'music' | 'text', origin: 'generated' | 'uploaded') => {
        if (origin === 'uploaded') {
            if (type === 'music') removeUploadedAudio(id);
            else removeUploadedImage(id);
        } else {
            removeItemFromProject(id);
        }
    }, [removeUploadedAudio, removeUploadedImage, removeItemFromProject]);

    if (isEmpty) {
        // ISSUE-1395 (audit): while the first history snapshot is in flight
        // the gallery used to flash "GALLERY IS EMPTY"; a failed sync was
        // only a transient toast. Show honest loading and error states.
        if (!isHistoryInitialized) {
            return (
                <div className="flex-1 p-6 flex flex-col items-center justify-center text-gray-500">
                    <div className="w-10 h-10 rounded-full border-2 border-gray-700 border-t-dept-creative animate-spin mb-4" />
                    <p className="text-xs">Loading your creations…</p>
                </div>
            );
        }
        if (historySyncError) {
            return (
                <div className="flex-1 p-6">
                    <ActionableEmptyState
                        icon={<ImageIcon size={28} />}
                        title="CLOUD SYNC UNAVAILABLE"
                        description={`${historySyncError} New assets you create will still appear here for this session.`}
                        actionLabel="Upload Media"
                        onAction={() => fileInputRef.current?.click()}
                        colorClasses={{
                            text: 'text-amber-400',
                            bg: 'bg-[#111]',
                            border: 'border-amber-500/20',
                            glow: 'shadow-amber-500/5'
                        }}
                    />
                </div>
            );
        }
        if (searchQuery.trim().length > 0) {
            return (
                <div className="flex-1 p-6">
                    <ActionableEmptyState
                        icon={<ImageIcon size={28} />}
                        title="NO ASSETS FOUND"
                        description={`No assets match your search for "${searchQuery.trim()}". Clear the search to view all catalog assets.`}
                        actionLabel={onClearSearch ? 'Clear Search' : undefined}
                        onAction={onClearSearch}
                        colorClasses={{
                            text: 'text-gray-400',
                            bg: 'bg-[#111]',
                            border: 'border-white/5',
                            glow: 'shadow-white/5'
                        }}
                    />
                </div>
            );
        }
        return (
            <div className="flex-1 p-6">
                <ActionableEmptyState
                    icon={<ImageIcon size={28} />}
                    title="GALLERY IS EMPTY"
                    description="Upload media or generate new assets to see them appear in your gallery."
                    actionLabel="Upload Media"
                    onAction={() => fileInputRef.current?.click()}
                    colorClasses={{
                        text: 'text-gray-400',
                        bg: 'bg-[#111]',
                        border: 'border-white/5',
                        glow: 'shadow-white/5'
                    }}
                />
                <input
                    data-testid="gallery-upload-input"
                    type="file"
                    ref={fileInputRef}
                    className="hidden"
                    onChange={handleFileUpload}
                    accept="image/*,video/*,audio/*"
                    multiple
                />
            </div>
        );
    }

    const gridClass = compact
        ? "grid grid-cols-2 gap-2"
        : "grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4";

    return (
        <div data-testid="creative-gallery" className={`flex-1 flex flex-col h-full overflow-hidden ${className}`}>
            {/* Upload Header - Optional if compact */}
            {!compact && (
                <div className="p-4 border-b border-gray-800 flex justify-between items-center">
                    <h2 className="text-sm font-bold text-gray-200">Asset Gallery</h2>
                    <div className="flex gap-2">
                        <button
                            onClick={() => fileInputRef.current?.click()}
                            className="text-xs flex items-center gap-2 px-3 py-1.5 bg-[#222] hover:bg-[#333] text-white rounded-md transition-colors"
                        >
                            <Upload size={14} />
                            Upload
                        </button>
                        <input
                            data-testid="gallery-upload-input"
                            type="file"
                            ref={fileInputRef}
                            className="hidden"
                            onChange={handleFileUpload}
                            accept="image/*,video/*,audio/*"
                            multiple
                        />
                    </div>
                </div>
            )}

            {/* Generation History */}
            <div ref={parentRef} className="flex-1 p-4 overflow-y-auto custom-scrollbar relative">
                {!compact && <h2 className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-4">All Assets</h2>}

                <div style={{ height: `${rowVirtualizer.getTotalSize()}px`, width: '100%', position: 'relative' }}>
                    {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                        const startIndex = virtualRow.index * columns;
                        const rowItems = allItems.slice(startIndex, startIndex + columns);

                        return (
                            <div
                                key={virtualRow.index}
                                data-index={virtualRow.index}
                                ref={rowVirtualizer.measureElement}
                                style={{
                                    position: 'absolute',
                                    top: 0,
                                    left: 0,
                                    width: '100%',
                                    transform: `translateY(${virtualRow.start}px)`,
                                    paddingBottom: '16px' // equivalent to gap-4
                                }}
                            >
                                <div className={gridClass}>
                                    {rowItems.map(item => (
                                        <GalleryItem
                                            key={item.id}
                                            item={item}
                                            onSelect={handleSelect}
                                            setVideoInput={setVideoInput}
                                            addCharacterReference={addCharacterReference}
                                            setSelectedItem={setSelectedItem}
                                            toast={toast}
                                            generationMode={generationMode}
                                            onDelete={_handleDelete}
                                            setPrompt={setPrompt}
                                            setViewMode={setViewMode}
                                            playTrack={playTrack}
                                            pauseTrack={pauseTrack}
                                            resumeTrack={resumeTrack}
                                            currentTrack={currentTrack}
                                            isPlaying={isPlaying}
                                            pinToClipboard={pinToClipboard}
                                            sendToModule={sendToModule}
                                            sendToStage={sendToStage}
                                            openInLayerEditor={openInLayerEditor}
                                            onDismissPanel={() => { if (isRightPanelOpen) toggleRightPanel(); }}
                                        />
                                    ))}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}
