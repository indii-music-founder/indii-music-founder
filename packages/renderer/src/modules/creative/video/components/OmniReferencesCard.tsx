import type React from 'react';
import { Image, X } from 'lucide-react';
import SectionCard from '@/components/ui/SectionCard';
import type { OmniTask, ReferenceMedia } from '@/modules/creative/video/omniWorkflowModel';

interface OmniReferencesCardProps {
    /** The references section is the open controller section (it also stays open while it holds references). */
    isSectionOpen: boolean;
    onToggle: () => void;
    omniTask: OmniTask;
    referenceMedia: ReferenceMedia[];
    setReferenceMedia: React.Dispatch<React.SetStateAction<ReferenceMedia[]>>;
    referenceVideos: ReferenceMedia[];
    setReferenceVideos: React.Dispatch<React.SetStateAction<ReferenceMedia[]>>;
    imageInputRef: React.RefObject<HTMLInputElement | null>;
    onImageUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onReferenceClipUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

/** Omni's references card: up to 8 reference images and 3 short video clips, each removable. */
export function OmniReferencesCard({ isSectionOpen, onToggle, omniTask, referenceMedia, setReferenceMedia, referenceVideos, setReferenceVideos, imageInputRef, onImageUpload, onReferenceClipUpload }: OmniReferencesCardProps) {
    return (
        <SectionCard
            title={`References (${referenceMedia.length}/8 img · ${referenceVideos.length}/3 clips)`}
            icon={<Image size={11} className="text-green-400" />}
            isOpen={isSectionOpen || referenceMedia.length > 0 || referenceVideos.length > 0}
            onToggle={onToggle}
        >
            <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold text-white uppercase tracking-widest font-mono flex items-center gap-1.5">
                        Reference images
                    </span>
                    <button
                        onClick={() => imageInputRef.current?.click()}
                        disabled={referenceMedia.length >= 8}
                        className="px-2 py-1 bg-green-500/10 hover:bg-green-500/15 disabled:opacity-40 border border-green-500/20 rounded text-[9px] font-bold uppercase font-mono text-green-300"
                    >
                        Add images
                    </button>
                    <input
                        type="file"
                        id="omni-image-file-input"
                        ref={imageInputRef}
                        accept="image/*"
                        multiple
                        onChange={onImageUpload}
                        className="sr-only"
                        aria-label="Upload Omni reference images"
                    />
                </div>
                {referenceMedia.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                        {referenceMedia.map((entry) => (
                            <button
                                key={entry.uri}
                                onClick={() => setReferenceMedia(prev => prev.filter(ref => ref.uri !== entry.uri))}
                                className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-mono bg-green-500/10 border border-green-500/20 text-green-200 hover:bg-green-500/20 transition-colors"
                                title={`Remove ${entry.label}`}
                            >
                                <span className="max-w-36 truncate">{entry.label}</span>
                                <X size={10} />
                            </button>
                        ))}
                    </div>
                ) : (
                    <p className="text-[9px] text-gray-500 leading-relaxed">Images are required for image mode; reference mode also accepts short video clips.</p>
                )}
                {omniTask === 'image_to_video' && referenceMedia.length > 1 && (
                    <p className="text-[9px] text-emerald-400">Image 1 is the start frame; image 2 is the exact end frame. Additional images guide identity and style.</p>
                )}

                <label className="text-[10px] font-bold text-white uppercase tracking-widest font-mono block pt-1">Reference video clips ({referenceVideos.length}/3)</label>
                <input type="file" accept="video/*" multiple disabled={referenceVideos.length >= 3}
                    onChange={onReferenceClipUpload} aria-label="Upload Omni video reference clips"
                    className="block w-full text-[10px] text-gray-400 file:mr-2 file:rounded file:border-0 file:bg-green-500/10 file:px-2 file:py-1 file:text-green-300" />
                <p className="text-[9px] text-gray-500">Each clip must be 3 seconds or shorter. Its audio is ignored; clips guide visuals only.</p>
                {referenceVideos.map(entry => <button key={entry.uri} type="button"
                    onClick={() => setReferenceVideos(previous => previous.filter(video => video.uri !== entry.uri))}
                    className="mr-1 rounded-full border border-green-500/20 px-2 py-1 text-[10px] text-green-200"
                    title={`Remove ${entry.label}`}>{entry.label} ×</button>)}
            </div>
        </SectionCard>
    );
}
