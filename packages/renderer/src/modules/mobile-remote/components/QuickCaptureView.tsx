import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Mic, Image as ImageIcon, Video, Send, Loader2, MapPin, FileText, Keyboard, Download, Receipt, UserPlus, Film, Smile, Sparkles } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { remoteRelayService, waitForDispatchConfirmation } from '@/services/agent/RemoteRelayService';
import { StorageService } from '@/services/StorageService';
import { useToast } from '@/core/context/ToastContext';
import { cn } from '@/lib/utils';
import { triggerHaptic } from '@/modules/mobile-remote/haptics';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { logger } from '@/utils/logger';
import { useStore } from '@/core/store';
import { EncounterService } from '@/services/encounters/EncounterService';
import QuickContactModal from '@/modules/mobile-remote/components/QuickContactModal';
import CameraViewfinderModal from '@/modules/mobile-remote/components/CameraViewfinderModal';
import { judgeMobileRemoteIntent, type MobileRemoteIntentJudgment } from '@/config/typesafeJudgments';
import { JevRemoteHintBar } from '@/modules/mobile-remote/components/JevRemoteHintBar';
import { audioExtensionForMimeType, downloadCapturedMedia, pickSupportedAudioMimeType } from '@/modules/mobile-remote/components/captureMedia';
import { remoteUi } from '@/modules/mobile-remote/remoteUi';

export interface QuickCaptureAttachment {
    url: string;
    mimeType: string;
    name: string;
}

const MIN_RECORDING_DURATION_MS = 300;

export default function QuickCaptureView({
    isPaired,
    onNavigateToChat,
    onNavigateTab,
    shortcutAction,
}: {
    isPaired: boolean;
    onNavigateToChat?: (attachment: QuickCaptureAttachment) => void;
    onNavigateTab?: (tab: 'home' | 'studio' | 'stream' | 'encounters' | 'road' | 'settings') => void;
    shortcutAction?: 'photo' | 'voice';
}) {
    const toast = useToast();
    const [isRecording, setIsRecording] = useState(false);
    const locationRequestId = useRef(0);
    // ISSUE-986: true from the moment Stop is tapped until the recorder's
    // async onstop actually delivers the audio blob. isRecording flips to
    // false immediately (so the mic button reads "Speak" again), but the
    // OTHER capture controls must stay blocked until finalization — otherwise
    // a photo/video picked in that gap gets silently clobbered when the
    // delayed audio blob lands on top of it.
    const [isFinalizingRecording, setIsFinalizingRecording] = useState(false);
    const [isDispatching, setIsDispatching] = useState(false);
    const [capturedAudioBlob, setCapturedAudioBlob] = useState<Blob | null>(null);
    const [capturedImageBlob, setCapturedImageBlob] = useState<{file: File, type: 'photo' | 'document' | 'receipt'} | null>(null);
    const [capturedVideoBlob, setCapturedVideoBlob] = useState<File | null>(null);
    const [momentText, setMomentText] = useState('');
    const [reviewUrl, setReviewUrl] = useState<string | null>(null);
    const [geoError, setGeoError] = useState<string | null>(null);
    const [showContactModal, setShowContactModal] = useState(false);
    const [cameraMode, setCameraMode] = useState<'photo' | 'video' | null>(null);
    const [jevHint, setJevHint] = useState<MobileRemoteIntentJudgment | null>(null);
    
    const photoInputRef = useRef<HTMLInputElement>(null);
    const selfieInputRef = useRef<HTMLInputElement>(null);
    const docInputRef = useRef<HTMLInputElement>(null);
    const receiptInputRef = useRef<HTMLInputElement>(null);
    const noteInputRef = useRef<HTMLInputElement>(null);
    const videoInputRef = useRef<HTMLInputElement>(null);
    
    const mediaRecorderRef = useRef<MediaRecorder | null>(null);
    const audioChunksRef = useRef<Blob[]>([]);
    const streamRef = useRef<MediaStream | null>(null);
    const isMountedRef = useRef(true);
    const recordingStartedAtRef = useRef(0);

    const reviewKind = capturedAudioBlob
        ? 'voice memo'
        : capturedImageBlob?.type === 'receipt'
            ? 'expense receipt'
            : capturedImageBlob?.type === 'photo'
                ? 'photo'
                : capturedImageBlob?.type === 'document'
                    ? 'document scan'
                    : capturedVideoBlob
                        ? 'video'
                        : null;

    const captureSignal = momentText.trim() || reviewKind || '';

    useEffect(() => {
        if (captureSignal.length < 4) return;
        let cancelled = false;
        const delayMs = momentText.trim().length > 0 ? 200 : 0;
        const timer = setTimeout(() => {
            void judgeMobileRemoteIntent({
                tab: 'capture',
                text: captureSignal,
                attachmentType: reviewKind,
            }).then((judgment) => {
                if (!cancelled) setJevHint(judgment);
            });
        }, delayMs);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [captureSignal, momentText, reviewKind]);

    const downloadReviewCopy = () => {
        const source = capturedAudioBlob ?? capturedImageBlob?.file ?? capturedVideoBlob;
        if (!source) return;
        const extension = capturedAudioBlob
            ? audioExtensionForMimeType(capturedAudioBlob.type)
            : capturedImageBlob?.file.name.split('.').pop() || capturedVideoBlob?.name.split('.').pop() || 'bin';
        downloadCapturedMedia(source, `indii-capture-${Date.now()}.${extension}`);
        toast.info('Downloaded a local copy of this capture.');
    };
    const hasGeolocation = typeof navigator !== 'undefined' && !!navigator.geolocation;

    useEffect(() => {
        const source = capturedAudioBlob ?? capturedImageBlob?.file ?? capturedVideoBlob;
        if (!source) {
            setReviewUrl(null);
            return;
        }

        const nextUrl = URL.createObjectURL(source);
        setReviewUrl(nextUrl);

        return () => {
            URL.revokeObjectURL(nextUrl);
        };
    }, [capturedAudioBlob, capturedImageBlob, capturedVideoBlob]);

    /**
     * ISSUE-985: stops the recorder AND the underlying tracks directly,
     * independent of the MediaRecorder's async `onstop` event — so the mic
     * is guaranteed dark immediately on explicit stop, unmount, page-hide,
     * or permission loss, regardless of pairing/dispatch state or whatever
     * state the recorder itself is in.
     */
    const stopRecording = useCallback(() => {
        const recorder = mediaRecorderRef.current;
        if (recorder && recorder.state !== 'inactive') {
            // ISSUE-986: the audio blob only lands once onstop fires
            // asynchronously — block photo/doc/video/pin/text replacement
            // until then, or a capture picked in this gap gets silently
            // clobbered when the delayed blob arrives on top of it.
            setIsFinalizingRecording(true);
            try {
                recorder.stop();
            } catch (error) {
                logger.error('[QuickCapture] Failed to stop media recorder:', error);
                setIsFinalizingRecording(false);
            }
        }
        streamRef.current?.getTracks().forEach(track => track.stop());
        streamRef.current = null;
        setIsRecording(false);
    }, []);

    // Track real mount state so a late onstop/onerror callback (which can
    // fire after unmount/tab-switch) never calls setState on a dead component.
    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
            // Geolocation has no browser cancellation handle. Invalidate any
            // callback that arrives after this surface is gone so it cannot
            // confirm/dispatch a venue pin from an abandoned screen.
            locationRequestId.current += 1;
        };
    }, []);

    // Unmount / tab-switch (QuickCaptureView is conditionally rendered by
    // MobileRemote's tab switch, so this fires on every tab change): the mic
    // must never stay live after this view disappears.
    useEffect(() => {
        return () => {
            streamRef.current?.getTracks().forEach(track => track.stop());
            streamRef.current = null;
        };
    }, []);

    // Backgrounding the app/tab mid-recording must not leave the mic live
    // with no way to stop it once the view regains focus.
    useEffect(() => {
        const onVisibilityChange = () => {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden' && mediaRecorderRef.current?.state === 'recording') {
                stopRecording();
            }
        };
        document.addEventListener('visibilitychange', onVisibilityChange);
        return () => document.removeEventListener('visibilitychange', onVisibilityChange);
    }, [stopRecording]);

    const handleMicTap = async () => {
        // Stop must always work, even if pairing dropped mid-recording —
        // this was the exact trap: !isPaired disabled the only stop control.
        if (isRecording) {
            triggerHaptic([50, 100]);
            stopRecording();
            return;
        }

        triggerHaptic([50, 100]);

        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            if (!isMountedRef.current) {
                stream.getTracks().forEach(track => track.stop());
                return;
            }
            const mimeType = pickSupportedAudioMimeType();
            const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
            streamRef.current = stream;
            mediaRecorderRef.current = recorder;
            audioChunksRef.current = [];

            // A rapid stop-then-restart can leave this session's async
            // callbacks (onstop/onerror/track.onended) firing after a NEWER
            // session has already taken over the refs — every callback below
            // closes over `recorder`/`stream` and only touches shared
            // refs/state when it's still the active session, so a stale
            // callback can never stomp a newer one's stream or blob.
            const isStillActiveSession = () => mediaRecorderRef.current === recorder;

            recorder.ondataavailable = (e) => {
                if (e.data.size > 0) audioChunksRef.current.push(e.data);
            };

            recorder.onstop = () => {
                if (isMountedRef.current && isStillActiveSession()) {
                    // ISSUE-987: label the blob with what the recorder actually
                    // produced (recorder.mimeType), never a hardcoded assumption.
                    const actualMimeType = recorder.mimeType || 'audio/webm';
                    const audioBlob = new Blob(audioChunksRef.current, { type: actualMimeType });
                    const durationMs = Date.now() - recordingStartedAtRef.current;

                    if (audioBlob.size === 0) {
                        toast.error('No audio was captured — try again.');
                    } else if (durationMs < MIN_RECORDING_DURATION_MS) {
                        toast.error('Recording was too short to save.');
                    } else {
                        setCapturedAudioBlob(audioBlob);
                    }
                    setIsFinalizingRecording(false);
                }
                stream.getTracks().forEach(track => track.stop());
                if (streamRef.current === stream) streamRef.current = null;
            };

            recorder.onerror = (event) => {
                logger.error('[QuickCapture] MediaRecorder error:', event);
                if (isMountedRef.current && isStillActiveSession()) {
                    toast.error('Recording failed unexpectedly.');
                    setIsFinalizingRecording(false);
                    stopRecording();
                } else {
                    stream.getTracks().forEach(track => track.stop());
                }
            };

            // A track can end on its own (permission revoked, device
            // disconnected) without ever going through our stop button —
            // treat that as a stop too so isRecording/UI never goes stale.
            stream.getTracks().forEach(track => {
                track.onended = () => {
                    if (isMountedRef.current && isStillActiveSession()) stopRecording();
                };
            });

            recordingStartedAtRef.current = Date.now();
            recorder.start();
            setIsRecording(true);
            clearMediaState();
        } catch (error) {
            logger.error('[QuickCapture] Failed to access microphone:', error);
            if (isMountedRef.current) {
                toast.error('Microphone access failed. Check microphone permissions and try again.');
                triggerHaptic([100, 200, 100]);
            }
        }
    };

    const clearMediaState = () => {
        setCapturedAudioBlob(null);
        setCapturedImageBlob(null);
        setCapturedVideoBlob(null);
    };

    const handleImageCapture = (e: React.ChangeEvent<HTMLInputElement>, type: 'photo' | 'document' | 'receipt') => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            clearMediaState();
            setCapturedImageBlob({ file, type });
        }
    };

    const handleVideoCapture = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            clearMediaState();
            setCapturedVideoBlob(file);
        }
    };

    const handlePinDrop = () => {
        if (isDispatching) return;
        triggerHaptic(50);
        setGeoError(null);
        
        if (!hasGeolocation) {
            const message = 'Location capture is unavailable in this browser.';
            setGeoError(message);
            toast.error(message);
            return;
        }

        setIsDispatching(true);
        const requestId = ++locationRequestId.current;
        navigator.geolocation.getCurrentPosition(
            async (position) => {
                if (!isMountedRef.current || requestId !== locationRequestId.current) return;
                try {
                    const latitude = position.coords.latitude;
                    const longitude = position.coords.longitude;
                    const accuracy = position.coords.accuracy;
                    const confirmed = await ConfirmDialog.call({
                        title: 'Send venue pin?',
                        message: `Latitude ${latitude.toFixed(5)}, longitude ${longitude.toFixed(5)}${Number.isFinite(accuracy) ? ` (±${Math.round(accuracy)} m)` : ''}.`,
                        confirmText: 'Send Pin',
                    });
                    if (!confirmed || !isMountedRef.current || requestId !== locationRequestId.current) return;
                    const capturedAt = new Date(position.timestamp).toISOString();
                    if (isPaired) {
                        await remoteRelayService.dispatchTask({
                            type: 'venue_log',
                            payload: { lat: latitude, lng: longitude, accuracyMeters: accuracy, capturedAt }
                        });
                        if (!isMountedRef.current || requestId !== locationRequestId.current) return;
                        toast.success('Venue pin sent to Studio.');
                    } else {
                        useStore.getState().addNote({
                            title: `Venue pin — ${new Date(position.timestamp).toLocaleString()}`,
                            content: `Latitude ${latitude}, longitude ${longitude}${Number.isFinite(accuracy) ? ` (±${Math.round(accuracy)} m)` : ''}\nCaptured ${capturedAt}`,
                            attachments: [],
                            tags: ['venue', 'mobile-capture'],
                        });
                        toast.success('Venue pin saved directly to Notes.');
                    }
                    triggerHaptic([50, 50, 50]);
                } catch (error) {
                    logger.error('[QuickCapture] Failed to dispatch pin:', error);
                    if (isMountedRef.current && requestId === locationRequestId.current) {
                        const message = error instanceof Error ? error.message : 'Unable to send venue pin. Please try again.';
                        setGeoError(message);
                        toast.error(message);
                        triggerHaptic([100, 200, 100]);
                    }
                } finally {
                    if (isMountedRef.current && requestId === locationRequestId.current) {
                        setIsDispatching(false);
                    }
                }
            },
            (error) => {
                if (!isMountedRef.current || requestId !== locationRequestId.current) return;
                logger.error('[QuickCapture] Error getting location:', error);
                // ISSUE-988: TIMEOUT gets a clearer message; every branch still
                // unlocks isDispatching so a stalled provider can't freeze capture.
                const message = error.code === error.TIMEOUT
                    ? 'Location request timed out. Please try again.'
                    : 'Location capture failed. Please try again.';
                setGeoError(message);
                toast.error(message);
                triggerHaptic([100, 200, 100]);
                setIsDispatching(false);
            },
            // ISSUE-988: without an explicit timeout, a stalled location
            // provider left isDispatching (and every capture control) locked
            // forever with no error and no recovery.
            { enableHighAccuracy: false, timeout: 15000, maximumAge: 0 }
        );
    };

    const handleTextSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const noteText = momentText.trim();
        if (!noteText || isDispatching) return;
        
        setIsDispatching(true);
        triggerHaptic(50);
        try {
            if (isPaired) {
                const taskId = await remoteRelayService.dispatchTask({ type: 'live_moment', payload: { noteText } });
                const outcome = await waitForDispatchConfirmation(taskId);
                if (outcome.status === 'failed') throw new Error(outcome.error?.message || 'Unable to save the note on the computer.');
                toast.success('Live moment saved to Notes on the computer.');
            } else {
                useStore.getState().addNote({
                    title: `Live moment — ${new Date().toLocaleString()}`,
                    content: noteText,
                    attachments: [],
                    tags: ['mobile-capture'],
                });
                toast.success('Live moment saved directly to Notes.');
            }
            setMomentText('');
            triggerHaptic([50, 50, 50]);
        } catch (error) {
            logger.error('[QuickCapture] Failed to dispatch text:', error);
            toast.error(error instanceof Error ? error.message : 'Unable to save this note.');
            triggerHaptic([100, 200, 100]);
        } finally {
            setIsDispatching(false);
        }
    };

    const handleDispatchMedia = async () => {
        setIsDispatching(true);
        triggerHaptic(50);
        let uploadedPath: string | null = null;
        let dispatchAccepted = false;
        
        try {
            const { auth } = await import('@/services/firebase');
            const userId = auth.currentUser?.uid;
            if (!userId) throw new Error("User not authenticated");

            let taskId: string | null = null;
            let downloadUrl: string | null = null;
            if (capturedAudioBlob) {
                // ISSUE-987: name the upload from the blob's real mimeType
                // instead of assuming .webm — Safari/WebKit commonly record
                // mp4/aac, and a mismatched extension breaks downstream
                // playback/transcription that infers format from the name.
                const extension = audioExtensionForMimeType(capturedAudioBlob.type);
                const filename = `voice_memo_${Date.now()}.${extension}`;
                const path = `users/${userId}/voice_memos/${filename}`;
                downloadUrl = await StorageService.uploadFile(capturedAudioBlob, path);
                uploadedPath = path;
                // The cloud Encounter pipeline transcribes this media and writes
                // one durable note. A parallel desktop task only created a raw
                // duplicate and could report completion before analysis.
            } else if (capturedImageBlob) {
                const file = capturedImageBlob.file;
                const isReceipt = capturedImageBlob.type === 'receipt';
                const filename = `${isReceipt ? 'receipt' : 'photo'}_${Date.now()}.${file.name.split('.').pop() || 'jpg'}`;
                const path = `users/${userId}/assets/${isReceipt ? 'receipts' : 'captured_media'}/${filename}`;
                downloadUrl = await StorageService.uploadFile(file, path);
                uploadedPath = path;
                if (isPaired && !isReceipt) {
                    taskId = await remoteRelayService.dispatchTask({
                        type: isReceipt ? 'receipt_log' : capturedImageBlob.type === 'document' ? 'document_scan' : 'media_capture',
                        payload: {
                            imageUrl: downloadUrl,
                            ...(isReceipt ? { noteText: 'Expense receipt captured via mobile' } : {})
                        }
                    });
                    dispatchAccepted = true;
                }
            } else if (capturedVideoBlob) {
                const filename = `video_${Date.now()}.${capturedVideoBlob.name.split('.').pop() || 'mp4'}`;
                const path = `users/${userId}/assets/captured_media/${filename}`;
                downloadUrl = await StorageService.uploadFile(capturedVideoBlob, path);
                uploadedPath = path;
                if (isPaired) {
                    taskId = await remoteRelayService.dispatchTask({ type: 'media_capture', payload: { videoUrl: downloadUrl } });
                    dispatchAccepted = true;
                }
            } else {
                return;
            }

            // Create a durable FieldEncounter document in Firestore so cloud AI processes it directly
            if (downloadUrl) {
                const assetType = capturedAudioBlob
                    ? 'audio'
                    : capturedVideoBlob
                        ? 'video'
                        : capturedImageBlob?.type === 'receipt'
                            ? 'receipt'
                            : capturedImageBlob?.type === 'document'
                                ? 'document'
                                : 'photo';

                const requiresAnalysis = assetType === 'audio' || assetType === 'receipt';
                await EncounterService.createEncounter({
                    assets: [{
                        type: assetType,
                        storagePath: uploadedPath || '',
                        downloadUrl: downloadUrl,
                        mimeType: capturedAudioBlob?.type || capturedImageBlob?.file.type || capturedVideoBlob?.type || 'application/octet-stream',
                        filename: uploadedPath ? uploadedPath.split('/').pop() : undefined,
                    }],
                    clientContext: momentText.trim() || undefined,
                }).then(() => {
                    if (requiresAnalysis) dispatchAccepted = true;
                }).catch((err) => {
                    if (requiresAnalysis) throw err;
                    logger.warn('[QuickCapture] Non-blocking encounter doc creation notice:', err);
                });
            }

            if (isPaired && taskId) {
                // ISSUE-983: don't clear the capture until the desktop confirms a
                // note actually exists — queue acceptance alone is not success.
                const outcome = await waitForDispatchConfirmation(taskId);
                if (outcome.status === 'failed') {
                    throw new Error(outcome.error?.message || 'Failed to save to Notes');
                }
            } else if (capturedAudioBlob || capturedImageBlob?.type === 'receipt') {
                toast.success('Capture saved to Encounters. Analysis is pending; review the result there.');
            } else {
                useStore.getState().addNote({
                    title: `Mobile capture — ${new Date().toLocaleString()}`,
                    content: reviewKind ? `Captured ${reviewKind} from mobile web.` : 'Captured from mobile web.',
                    attachments: downloadUrl ? [downloadUrl] : [],
                    tags: ['mobile-capture'],
                });
                toast.success('Capture saved and synced to Encounters.');
            }

            clearCapture();
            triggerHaptic([50, 50, 50]);
        } catch (error) {
            // If queue creation failed, no durable task refers to this upload.
            // Preserve the local preview for retry, but remove the orphaned blob.
            if (uploadedPath && !dispatchAccepted) {
                await StorageService.deleteFile(uploadedPath);
            }
            logger.error('[QuickCapture] Failed to dispatch media:', error);
            toast.error(error instanceof Error ? error.message : 'Failed to save to Notes');
            triggerHaptic([100, 200, 100]);
        } finally {
            setIsDispatching(false);
        }
    };

    const handleSendToEditor = async (destination: 'photo' | 'video') => {
        const sourceFile = capturedVideoBlob || capturedImageBlob?.file || capturedAudioBlob;
        if (!sourceFile) return;
        if (!isPaired) {
            toast.error('Reconnect Studio to open this capture on the computer. Your capture has been kept.');
            return;
        }

        setIsDispatching(true);
        triggerHaptic([40, 80]);
        let uploadedPath: string | null = null;
        let dispatchAccepted = false;

        try {
            const { auth } = await import('@/services/firebase');
            const userId = auth.currentUser?.uid;
            if (!userId) throw new Error('User not authenticated');

            const mediaKind = capturedVideoBlob ? 'video' : capturedAudioBlob ? 'audio' : 'image';
            const ext = capturedAudioBlob
                ? audioExtensionForMimeType(capturedAudioBlob.type)
                : (sourceFile as File).name?.split('.').pop() || (mediaKind === 'video' ? 'mp4' : 'jpg');
            const filename = `editor_${mediaKind}_${Date.now()}.${ext}`;
            const path = `users/${userId}/assets/editor_intake/${filename}`;

            const downloadUrl = await StorageService.uploadFile(sourceFile, path);
            uploadedPath = path;

            const taskId = await remoteRelayService.dispatchTask({
                type: 'editor_import',
                payload: {
                    videoUrl: mediaKind === 'video' ? downloadUrl : undefined,
                    imageUrl: mediaKind === 'image' ? downloadUrl : undefined,
                    audioUrl: mediaKind === 'audio' ? downloadUrl : undefined,
                    mediaType: mediaKind,
                    editorDestination: destination,
                    title: `Field ${mediaKind === 'video' ? 'Footage' : mediaKind === 'image' ? 'Photo' : 'Audio Memo'}`,
                },
            });
            dispatchAccepted = true;

            const outcome = await waitForDispatchConfirmation(taskId);
            if (outcome.status === 'failed') {
                throw new Error(outcome.error?.message || 'Failed to import into Studio Editor');
            }
            toast.success(destination === 'photo' ? 'Photo saved and opened in Studio Photo Editor.' : 'Opened in Studio Timeline Editor.');


            clearCapture();
            triggerHaptic([50, 100, 50]);
        } catch (error) {
            // A rejected dispatch has no desktop consumer. Once the relay
            // accepts a task, preserve the blob even if confirmation times out.
            if (uploadedPath && !dispatchAccepted) {
                await StorageService.deleteFile(uploadedPath).catch((cleanupError) => {
                    logger.warn('[QuickCapture] Could not remove unreferenced editor upload:', cleanupError);
                });
            }
            logger.error('[QuickCapture] Failed to open media in editor:', error);
            toast.error(error instanceof Error ? error.message : 'Failed to open in editor');
            triggerHaptic([100, 200, 100]);
        } finally {
            setIsDispatching(false);
        }
    };

    const handleSendToBoardroom = async () => {
        const sourceFile = capturedImageBlob?.file || capturedVideoBlob;
        if (!sourceFile) return;

        setIsDispatching(true);
        triggerHaptic([40, 80]);
        let uploadedPath: string | null = null;

        try {
            const { auth } = await import('@/services/firebase');
            const userId = auth.currentUser?.uid;
            if (!userId) throw new Error('User not authenticated');

            const isVideo = !!capturedVideoBlob;
            const ext = (sourceFile as File).name?.split('.').pop() || (isVideo ? 'mp4' : 'jpg');
            const captureType = isVideo ? 'video' : capturedImageBlob?.type ?? 'photo';
            const filename = `${captureType}_${Date.now()}.${ext}`;
            const path = `users/${userId}/assets/boardroom_attachments/${filename}`;

            const downloadUrl = await StorageService.uploadFile(sourceFile, path);
            uploadedPath = path;

            // Durable Encounter doc for cloud synchronization
            await EncounterService.createEncounter({
                assets: [{
                    type: captureType,
                    storagePath: uploadedPath || '',
                    downloadUrl: downloadUrl,
                    mimeType: (sourceFile as File).type || (isVideo ? 'video/mp4' : 'image/jpeg'),
                    filename: filename,
                }],
                clientContext: momentText.trim() || 'Mobile media attached to Boardroom',
            }).catch((err) => {
                logger.warn('[QuickCapture] Non-blocking encounter doc creation notice:', err);
            });

            toast.success('Attached to Boardroom!');
            clearCapture();

            if (onNavigateToChat) {
                onNavigateToChat({
                    url: downloadUrl,
                    mimeType: (sourceFile as File).type || (isVideo ? 'video/mp4' : 'image/jpeg'),
                    name: filename,
                });
            }
        } catch (error) {
            logger.error('[QuickCapture] Failed to send media to Boardroom:', error);
            toast.error(error instanceof Error ? error.message : 'Failed to attach to Boardroom');
            triggerHaptic([100, 200, 100]);
        } finally {
            setIsDispatching(false);
        }
    };

    const clearCapture = () => {
        clearMediaState();
        if (photoInputRef.current) photoInputRef.current.value = '';
        if (selfieInputRef.current) selfieInputRef.current.value = '';
        if (docInputRef.current) docInputRef.current.value = '';
        if (receiptInputRef.current) receiptInputRef.current.value = '';
        if (videoInputRef.current) videoInputRef.current.value = '';
    };

    const captureBusy = isDispatching || isRecording || isFinalizingRecording;
    const captureTypes: Array<{ label: string; icon: typeof Mic; onClick: () => void; title: string; disabled?: boolean }> = [
        { label: 'Contact', icon: UserPlus, title: 'Add Contact', onClick: () => { triggerHaptic(30); setShowContactModal(true); } },
        { label: 'Photo', icon: ImageIcon, title: 'Take Photo', onClick: () => setCameraMode('photo') },
        { label: 'Video', icon: Video, title: 'Record Video', onClick: () => setCameraMode('video') },
        { label: 'Selfie', icon: Smile, title: 'Take Selfie', onClick: () => selfieInputRef.current?.click() },
        { label: 'Document', icon: FileText, title: 'Scan Document', onClick: () => docInputRef.current?.click() },
        { label: 'Receipt', icon: Receipt, title: 'Scan Expense Receipt', onClick: () => receiptInputRef.current?.click() },
        { label: hasGeolocation ? 'Location' : 'Location off', icon: MapPin, title: 'Drop Pin', onClick: handlePinDrop, disabled: !hasGeolocation },
        { label: 'Note', icon: Keyboard, title: 'Write a note', onClick: () => noteInputRef.current?.focus() },
    ];

    return (
        <div className="flex flex-col items-center select-none">
            {shortcutAction && (
                <button
                    type="button"
                    onClick={() => shortcutAction === 'photo' ? photoInputRef.current?.click() : void handleMicTap()}
                    className={cn(remoteUi.primaryButton, 'mb-4 w-full')}
                >
                    {shortcutAction === 'photo' ? 'Open camera' : 'Start voice memo'}
                </button>
            )}

            {/* The one bold element: the record button. */}
            <div className="relative flex items-center justify-center pt-2 pb-1">
                {isRecording && (
                    <motion.div
                        initial={{ scale: 0.9, opacity: 0.5 }}
                        animate={{ scale: 1.35, opacity: 0 }}
                        transition={{ repeat: Infinity, duration: 1.4 }}
                        className="absolute inset-0 rounded-full bg-[#E53935] pointer-events-none"
                    />
                )}
                <motion.button
                    whileTap={{ scale: 0.94 }}
                    onClick={handleMicTap}
                    disabled={!isRecording && isDispatching}
                    aria-pressed={isRecording}
                    aria-label={isRecording ? 'Stop recording' : 'Start recording a voice memo'}
                    className={cn(
                        'relative z-10 size-36 rounded-full flex flex-col items-center justify-center gap-2 transition-colors cursor-pointer',
                        'focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#FFB800]/40',
                        isRecording
                            ? 'bg-[#E53935] text-white'
                            : 'bg-gradient-to-b from-[#FFD700] via-[#FFB800] to-[#E65100] text-[#1A1205] shadow-[0_12px_40px_rgba(255,184,0,0.25)]'
                    )}
                >
                    <Mic className={cn('size-10', isRecording && 'motion-safe:animate-pulse')} strokeWidth={2.2} />
                    <span className="text-sm font-semibold" role="status">
                        {isRecording ? 'Tap to stop' : 'Voice memo'}
                    </span>
                </motion.button>
            </div>
            <p className={cn(remoteUi.muted, 'mt-3 text-center')}>
                {isRecording
                    ? 'Recording. Tap again to stop and review.'
                    : isPaired ? 'Saves to your feed and sends to Studio.' : 'Saves to your feed. Studio gets it when it reconnects.'}
            </p>

            <div className="mt-6 grid w-full grid-cols-4 gap-2">
                {captureTypes.map(({ label, icon: Icon, onClick, title, disabled }) => (
                    <button
                        key={title}
                        type="button"
                        onClick={onClick}
                        disabled={captureBusy || disabled}
                        title={title}
                        className={remoteUi.tile}
                    >
                        <Icon className="size-5 text-stone-300" aria-hidden="true" />
                        <span className="text-xs font-medium">{label}</span>
                    </button>
                ))}
            </div>
            <input type="file" accept="image/*" capture="environment" className="hidden" aria-label="Document photo" ref={docInputRef} onChange={(e) => handleImageCapture(e, 'document')} />
            <input type="file" accept="image/*" capture="environment" className="hidden" aria-label="Photo" ref={photoInputRef} onChange={(e) => handleImageCapture(e, 'photo')} />
            <input type="file" accept="image/*" capture="user" className="hidden" aria-label="Selfie" ref={selfieInputRef} onChange={(e) => handleImageCapture(e, 'photo')} />
            <input type="file" accept="video/*" capture="environment" className="hidden" aria-label="Video file" ref={videoInputRef} onChange={handleVideoCapture} />
            <input type="file" accept="image/*" capture="environment" className="hidden" aria-label="Receipt photo" ref={receiptInputRef} onChange={(e) => handleImageCapture(e, 'receipt')} />

            {!hasGeolocation && (
                <p className={cn(remoteUi.muted, 'mt-2 w-full text-center')}>
                    Location capture is unavailable in this browser.
                </p>
            )}
            {geoError && (
                <p role="alert" className="mt-2 w-full text-center text-xs text-red-300">
                    {geoError}
                </p>
            )}

            <div className="mt-4 w-full space-y-2">
                <JevRemoteHintBar
                    judgment={captureSignal.length >= 4 ? jevHint : null}
                    onAction={onNavigateTab ? (judgment) => onNavigateTab(judgment.recommendedTab) : undefined}
                />
                <form onSubmit={handleTextSubmit} className="flex items-center gap-2">
                    <input
                        ref={noteInputRef}
                        type="text"
                        value={momentText}
                        onChange={(e) => setMomentText(e.target.value)}
                        placeholder="Write a note…"
                        aria-label="Note"
                        disabled={captureBusy}
                        className={remoteUi.input}
                    />
                    <button
                        type="submit"
                        aria-label="Save note"
                        disabled={!momentText.trim() || isDispatching}
                        className={cn(remoteUi.sendButton, 'size-11')}
                    >
                        {isDispatching ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                    </button>
                </form>
            </div>

            {/* Quick Contact Modal */}
            <QuickContactModal
                isOpen={showContactModal}
                onClose={() => setShowContactModal(false)}
            />
            {cameraMode && <CameraViewfinderModal
                mode={cameraMode}
                onClose={() => setCameraMode(null)}
                onFallback={() => cameraMode === 'photo' ? photoInputRef.current?.click() : videoInputRef.current?.click()}
                onPhoto={file => {
                    clearMediaState();
                    setCapturedImageBlob({ file, type: 'photo' });
                }}
                onVideo={file => {
                    clearMediaState();
                    setCapturedVideoBlob(file);
                }}
            />}

            {/* Review card for captured media */}
            <AnimatePresence>
                {(capturedAudioBlob || capturedImageBlob || capturedVideoBlob) && !isRecording && (
                    <motion.div
                        initial={{ opacity: 0, y: 16 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 16 }}
                        className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] inset-x-3 z-50 mx-auto max-w-md max-h-[75dvh] overflow-y-auto rounded-2xl border border-white/10 bg-[#211b16] shadow-[0_24px_60px_rgba(0,0,0,0.6)]"
                    >
                        <div className="p-4">
                            <p className={remoteUi.sectionTitle}>Review before saving</p>
                            <p className={cn(remoteUi.muted, 'mt-1')}>
                                {reviewKind ? `Captured ${reviewKind}. ` : ''}
                                {capturedAudioBlob || capturedImageBlob?.type === 'receipt'
                                    ? 'It uploads to your vault and the result shows up in your feed.'
                                    : 'It uploads to your vault and is saved to Notes for your team.'}
                            </p>

                            <div className="mt-3 overflow-hidden rounded-xl border border-white/10 bg-black/40">
                                {capturedAudioBlob && reviewUrl && (
                                    <div className="p-3">
                                        <audio controls src={reviewUrl} className="w-full" />
                                    </div>
                                )}
                                {capturedImageBlob && reviewUrl && (
                                    <img
                                        src={reviewUrl}
                                        alt={capturedImageBlob.type === 'photo' ? 'Captured photo preview' : 'Captured document preview'}
                                        className="max-h-64 w-full object-contain bg-black"
                                    />
                                )}
                                {capturedVideoBlob && reviewUrl && (
                                    <video controls src={reviewUrl} className="max-h-64 w-full bg-black" />
                                )}
                            </div>

                            <div className="mt-3 grid gap-2">
                                {(capturedImageBlob || capturedVideoBlob) && (
                                    <button onClick={handleSendToBoardroom} disabled={isDispatching} className={remoteUi.secondaryButton}>
                                        <Sparkles className="size-4" aria-hidden="true" />
                                        Attach to Boardroom chat
                                    </button>
                                )}
                                {capturedImageBlob?.type === 'photo' && (
                                    <button onClick={() => void handleSendToEditor('photo')} disabled={isDispatching} className={remoteUi.secondaryButton}>
                                        <ImageIcon className="size-4" aria-hidden="true" />
                                        Open in Studio Photo Editor
                                    </button>
                                )}
                                {(capturedVideoBlob || capturedAudioBlob || (capturedImageBlob && capturedImageBlob.type === 'photo')) && (
                                    <button onClick={() => void handleSendToEditor('video')} disabled={isDispatching} className={remoteUi.secondaryButton}>
                                        <Film className="size-4" aria-hidden="true" />
                                        Open &amp; Edit in Studio Video Editor
                                    </button>
                                )}
                            </div>

                            <div className="mt-3 flex items-center gap-2">
                                <button
                                    onClick={downloadReviewCopy}
                                    disabled={isDispatching}
                                    className={cn(remoteUi.iconButton, 'border border-white/10')}
                                    aria-label="Download local copy"
                                    title="Download local copy"
                                >
                                    <Download className="size-4" />
                                </button>
                                <button onClick={clearCapture} disabled={isDispatching} className={cn(remoteUi.secondaryButton, 'flex-1')}>
                                    Retake
                                </button>
                                <button onClick={handleDispatchMedia} disabled={isDispatching} className={cn(remoteUi.primaryButton, 'flex-1')}>
                                    {isDispatching ? (
                                        <>
                                            <Loader2 className="size-4 animate-spin" />
                                            Saving
                                        </>
                                    ) : (
                                        capturedAudioBlob || capturedImageBlob?.type === 'receipt' ? 'Save for analysis' : 'Save to Notes'
                                    )}
                                </button>
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}
