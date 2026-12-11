import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';
import { deleteObject, getMetadata, ref, uploadBytes } from 'firebase/storage';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const PROJECT_ID = 'indii-storage-rules-test';
const OWNER_ID = 'owner-1';
const HASH = 'a'.repeat(64);
const FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_TEST_HOST ?? '127.0.0.1';
const FIRESTORE_EMULATOR_PORT = Number(process.env.FIRESTORE_EMULATOR_TEST_PORT ?? 8080);
const STORAGE_EMULATOR_HOST = process.env.STORAGE_EMULATOR_TEST_HOST ?? '127.0.0.1';
const STORAGE_EMULATOR_PORT = Number(process.env.STORAGE_EMULATOR_TEST_PORT ?? 9199);

describe('immutable canonical masters', () => {
    let testEnv: RulesTestEnvironment;

    beforeAll(async () => {
        testEnv = await initializeTestEnvironment({
            projectId: PROJECT_ID,
            storage: {
                host: STORAGE_EMULATOR_HOST,
                port: STORAGE_EMULATOR_PORT,
                rules: readFileSync(resolve(__dirname, '../../../storage.rules'), 'utf8'),
            },
        });
    });

    afterAll(async () => {
        await testEnv?.cleanup();
    });

    function ownerStorage() {
        return testEnv.authenticatedContext(OWNER_ID, {
            email: 'owner@example.com',
            firebase: { sign_in_provider: 'password' },
        }).storage();
    }

    function otherUserStorage() {
        return testEnv.authenticatedContext('other-user', {
            email: 'other@example.com',
            firebase: { sign_in_provider: 'password' },
        }).storage();
    }

    const metadata = {
        contentType: 'audio/wav',
        customMetadata: {
            contentHash: HASH,
            immutable: 'true',
            masterFingerprint: 'SONIC-owner-master',
            ownerId: OWNER_ID,
            originalFileName: 'master.wav',
        },
    };

    it('allows the owner to create a valid content-addressed master exactly once', async () => {
        const master = ref(ownerStorage(), `masters/${OWNER_ID}/${HASH}/original.wav`);
        await assertSucceeds(uploadBytes(master, new Uint8Array([1, 2, 3]), metadata));
        await assertFails(uploadBytes(master, new Uint8Array([4, 5, 6]), metadata));
    });

    it('prevents the owner from deleting a canonical master', async () => {
        const master = ref(ownerStorage(), `masters/${OWNER_ID}/${HASH}/original.wav`);
        await assertFails(deleteObject(master));
    });

    it('rejects paths whose content hash or immutable metadata is malformed', async () => {
        const malformed = ref(ownerStorage(), `masters/${OWNER_ID}/not-a-hash/original.wav`);
        await assertFails(uploadBytes(malformed, new Uint8Array([1]), metadata));

        const missingProtection = ref(ownerStorage(), `masters/${OWNER_ID}/${'b'.repeat(64)}/original.wav`);
        await assertFails(uploadBytes(missingProtection, new Uint8Array([1]), {
            contentType: 'audio/wav',
            customMetadata: {
                contentHash: 'b'.repeat(64),
                ownerId: OWNER_ID,
            },
        }));
    });

    it('prevents another account from reading or writing the owner master', async () => {
        const master = ref(otherUserStorage(), `masters/${OWNER_ID}/${HASH}/original.wav`);
        await assertFails(getMetadata(master));
        await assertFails(uploadBytes(master, new Uint8Array([9]), {
            ...metadata,
            customMetadata: {
                ...metadata.customMetadata,
                ownerId: 'other-user',
            },
        }));
    });
});

describe('user Trash quarantine', () => {
    let testEnv: RulesTestEnvironment;

    beforeAll(async () => {
        testEnv = await initializeTestEnvironment({
            projectId: `${PROJECT_ID}-trash`,
            storage: {
                host: STORAGE_EMULATOR_HOST,
                port: STORAGE_EMULATOR_PORT,
                rules: readFileSync(resolve(__dirname, '../../../storage.rules'), 'utf8'),
            },
        });
    });

    afterAll(async () => {
        await testEnv?.cleanup();
    });

    function ownerStorage() {
        return testEnv.authenticatedContext(OWNER_ID, {
            email: 'owner@example.com',
            firebase: { sign_in_provider: 'password' },
        }).storage();
    }

    it('prevents client writes to quarantine despite the general owner match', async () => {
        const payload = ref(ownerStorage(), `users/${OWNER_ID}/trash/trash_safe_1/payload.png`);
        await assertFails(uploadBytes(payload, new Uint8Array([1, 2, 3]), { contentType: 'image/png' }));
    });

    it('keeps normal uploads and explicit temporary cleanup working', async () => {
        const normal = ref(ownerStorage(), `users/${OWNER_ID}/brand_assets/logo.png`);
        await assertSucceeds(uploadBytes(normal, new Uint8Array([1]), { contentType: 'image/png' }));
        await assertFails(deleteObject(normal));

        const temporary = ref(ownerStorage(), `users/${OWNER_ID}/tmp/capture.png`);
        await assertSucceeds(uploadBytes(temporary, new Uint8Array([1]), { contentType: 'image/png' }));
        await assertSucceeds(deleteObject(temporary));
    });
});

describe('immutable canonical cover art', () => {
    let testEnv: RulesTestEnvironment;

    beforeAll(async () => {
        testEnv = await initializeTestEnvironment({
            projectId: `${PROJECT_ID}-covers`,
            storage: {
                host: STORAGE_EMULATOR_HOST,
                port: STORAGE_EMULATOR_PORT,
                rules: readFileSync(resolve(__dirname, '../../../storage.rules'), 'utf8'),
            },
        });
    });

    afterAll(async () => {
        await testEnv?.cleanup();
    });

    function ownerStorage() {
        return testEnv.authenticatedContext(OWNER_ID, {
            email: 'owner@example.com',
            firebase: { sign_in_provider: 'password' },
        }).storage();
    }

    function otherUserStorage() {
        return testEnv.authenticatedContext('other-user', {
            email: 'other@example.com',
            firebase: { sign_in_provider: 'password' },
        }).storage();
    }

    const metadata = {
        contentType: 'image/png',
        customMetadata: {
            contentHash: HASH,
            immutable: 'true',
            ownerId: OWNER_ID,
            originalFileName: 'release-cover.png',
        },
    };

    it('allows an owner to create a canonical JPEG/PNG cover exactly once', async () => {
        const cover = ref(ownerStorage(), `covers/${OWNER_ID}/${HASH}/original.png`);
        await assertSucceeds(uploadBytes(cover, new Uint8Array([137, 80, 78, 71]), metadata));
        await assertFails(uploadBytes(cover, new Uint8Array([137, 80, 78, 72]), metadata));
    });

    it('rejects mutable, malformed, and cross-owner canonical cover writes', async () => {
        const missingProtection = ref(ownerStorage(), `covers/${OWNER_ID}/${'b'.repeat(64)}/original.jpg`);
        await assertFails(uploadBytes(missingProtection, new Uint8Array([1]), {
            contentType: 'image/jpeg',
            customMetadata: { contentHash: 'b'.repeat(64), ownerId: OWNER_ID },
        }));

        const malformed = ref(ownerStorage(), `covers/${OWNER_ID}/not-a-hash/original.png`);
        await assertFails(uploadBytes(malformed, new Uint8Array([1]), metadata));

        const foreign = ref(otherUserStorage(), `covers/${OWNER_ID}/${HASH}/original.png`);
        await assertFails(getMetadata(foreign));
        await assertFails(uploadBytes(foreign, new Uint8Array([1]), {
            ...metadata,
            customMetadata: { ...metadata.customMetadata, ownerId: 'other-user' },
        }));
    });

    it('prevents owner deletion and replacement after canonical cover creation', async () => {
        const cover = ref(ownerStorage(), `covers/${OWNER_ID}/${'c'.repeat(64)}/original.png`);
        const coverMetadata = {
            ...metadata,
            customMetadata: { ...metadata.customMetadata, contentHash: 'c'.repeat(64) },
        };
        await assertSucceeds(uploadBytes(cover, new Uint8Array([137, 80, 78, 71]), coverMetadata));
        await assertFails(deleteObject(cover));
    });
});

describe('RAG Document Uploads (/rag-sources)', () => {
    let testEnv: RulesTestEnvironment;
    const OWNER_ID = 'rag-owner';

    beforeAll(async () => {
        testEnv = await initializeTestEnvironment({
            projectId: 'indii-storage-rules-test-rag',
            storage: {
                host: STORAGE_EMULATOR_HOST,
                port: STORAGE_EMULATOR_PORT,
                rules: readFileSync(resolve(__dirname, '../../../storage.rules'), 'utf8'),
            },
        });
    });

    beforeEach(async () => {
        await testEnv.clearStorage();
    });

    afterAll(async () => {
        await testEnv?.cleanup();
    });

    const storageFor = (uid: string) => testEnv.authenticatedContext(uid, {
        email: `${uid}@example.com`,
        firebase: { sign_in_provider: 'password' },
    }).storage();

    const HASH = 'a'.repeat(64);
    const pathTxt = `rag-sources/${OWNER_ID}/${HASH}/original.txt`;
    const pathPdf = `rag-sources/${OWNER_ID}/${HASH}/original.pdf`;

    it('should allow owner to upload canonical RAG document with exact hash and limits', async () => {
        const bytes = new Uint8Array([1, 2, 3]);
        await assertSucceeds(uploadBytes(ref(storageFor(OWNER_ID), pathTxt), bytes, {
            contentType: 'text/plain',
            customMetadata: {
                contentHash: HASH,
                ownerId: OWNER_ID,
                immutable: 'true',
                originalFileName: 'test.txt'
            }
        }));
        await assertSucceeds(uploadBytes(ref(storageFor(OWNER_ID), pathPdf), bytes, {
            contentType: 'application/pdf',
            customMetadata: {
                contentHash: HASH,
                ownerId: OWNER_ID,
                immutable: 'true',
                originalFileName: 'test.pdf'
            }
        }));
    });

    it('should reject unauthenticated or cross-tenant RAG uploads', async () => {
        const bytes = new Uint8Array([1, 2, 3]);
        const meta = {
            contentType: 'text/plain',
            customMetadata: {
                contentHash: HASH,
                ownerId: 'other-user',
                immutable: 'true',
                originalFileName: 'test.txt'
            }
        };
        await assertFails(uploadBytes(ref(storageFor('other-user'), pathTxt), bytes, meta));
        await assertFails(uploadBytes(ref(testEnv.unauthenticatedContext().storage(), pathTxt), bytes, meta));
    });

    it('should reject RAG uploads with missing or invalid metadata', async () => {
        const bytes = new Uint8Array([1, 2, 3]);
        await assertFails(uploadBytes(ref(storageFor(OWNER_ID), pathTxt), bytes, {
            contentType: 'text/plain',
            customMetadata: {
                originalFileName: 'test.txt'
            }
        }));
    });

    it('should reject RAG uploads with invalid file extension or mime type', async () => {
        const bytes = new Uint8Array([1, 2, 3]);
        const invalidExt = `rag-sources/${OWNER_ID}/${HASH}/original.docx`;
        await assertFails(uploadBytes(ref(storageFor(OWNER_ID), invalidExt), bytes, {
            contentType: 'application/msword',
            customMetadata: {
                contentHash: HASH,
                ownerId: OWNER_ID,
                immutable: 'true',
                originalFileName: 'test.docx'
            }
        }));
    });

    it('should reject modifications or deletions of RAG documents', async () => {
        const hashImmutable = 'c'.repeat(64);
        const pathImmutable = `rag-sources/${OWNER_ID}/${hashImmutable}/original.txt`;
        const bytes = new Uint8Array([1, 2, 3]);
        const meta = {
            contentType: 'text/plain',
            customMetadata: {
                contentHash: hashImmutable,
                ownerId: OWNER_ID,
                immutable: 'true',
                originalFileName: 'test.txt'
            }
        };
        await assertSucceeds(uploadBytes(ref(storageFor(OWNER_ID), pathImmutable), bytes, meta));

        await assertFails(deleteObject(ref(storageFor(OWNER_ID), pathImmutable)));
        await assertFails(uploadBytes(ref(storageFor(OWNER_ID), pathImmutable), new Uint8Array([4, 5]), meta));
    });
});

describe('owner-bound long-recording staging', () => {
    let testEnv: RulesTestEnvironment;
    const sessionId = 'd'.repeat(40);
    const path = `session-media/${OWNER_ID}/${sessionId}/staging/original.mp4`;
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const customMetadata = {
        ownerUid: OWNER_ID,
        organizationId: 'org-video-1',
        projectId: 'project-video-1',
        sessionId,
        uploadSessionId: `upload-${sessionId}`,
    };

    beforeAll(async () => {
        testEnv = await initializeTestEnvironment({
            // Cross-service Storage Rules reads are routed through the CLI's
            // active emulator project, so this suite must use that same ID.
            projectId: 'indii-music-founder',
            firestore: {
                host: FIRESTORE_EMULATOR_HOST,
                port: FIRESTORE_EMULATOR_PORT,
                rules: readFileSync(resolve(__dirname, '../../../firestore.rules'), 'utf8'),
            },
            storage: {
                host: STORAGE_EMULATOR_HOST,
                port: STORAGE_EMULATOR_PORT,
                rules: readFileSync(resolve(__dirname, '../../../storage.rules'), 'utf8'),
            },
        });
    });

    beforeEach(async () => {
        await testEnv.clearFirestore();
        await testEnv.withSecurityRulesDisabled(async (ctx) => {
            await setDoc(doc(ctx.firestore(), 'videoSessions', sessionId), {
                schemaVersion: 'video-session.v1',
                sessionId,
                ownerUid: OWNER_ID,
                organizationId: customMetadata.organizationId,
                projectId: customMetadata.projectId,
                uploadSessionId: customMetadata.uploadSessionId,
                stagingPath: path,
                expectedByteSize: bytes.byteLength,
                expectedMimeType: 'video/mp4',
                status: 'uploading',
            });
        });
    });

    afterAll(async () => {
        await testEnv?.cleanup();
    });

    const storageFor = (uid: string) => testEnv.authenticatedContext(uid, {
        email: `${uid}@example.com`,
        firebase: { sign_in_provider: 'password' },
    }).storage();

    it('allows the owner to upload only the exact authorized staging object', async () => {
        await assertSucceeds(uploadBytes(ref(storageFor(OWNER_ID), path), bytes, {
            contentType: 'video/mp4',
            customMetadata,
        }));
    });

    it('denies cross-owner use and identity metadata substitution', async () => {
        await assertFails(uploadBytes(ref(storageFor('other-user'), path), bytes, {
            contentType: 'video/mp4',
            customMetadata: { ...customMetadata, ownerUid: 'other-user' },
        }));
        await assertFails(uploadBytes(ref(storageFor(OWNER_ID), path), bytes, {
            contentType: 'video/mp4',
            customMetadata: { ...customMetadata, projectId: 'attacker-project' },
        }));
    });

    it('denies mismatched size/MIME and client-managed originals', async () => {
        await assertFails(uploadBytes(ref(storageFor(OWNER_ID), path), new Uint8Array([1]), {
            contentType: 'video/mp4',
            customMetadata,
        }));
        await assertFails(uploadBytes(ref(storageFor(OWNER_ID), path), bytes, {
            contentType: 'video/webm',
            customMetadata,
        }));
        await assertFails(uploadBytes(
            ref(storageFor(OWNER_ID), `session-media/${OWNER_ID}/${sessionId}/original/${HASH}.mp4`),
            bytes,
            { contentType: 'video/mp4', customMetadata },
        ));
    });

    it('prevents client deletion of staging and managed objects', async () => {
        const staging = ref(storageFor(OWNER_ID), path);
        await assertSucceeds(uploadBytes(staging, bytes, { contentType: 'video/mp4', customMetadata }));
        await assertFails(deleteObject(staging));
    });
});

describe('private project render outputs', () => {
    let testEnv: RulesTestEnvironment;
    const path = `private-renders/${OWNER_ID}/project-1/render-1/master-pass/final_output.mp4`;

    beforeAll(async () => {
        testEnv = await initializeTestEnvironment({
            projectId: 'indii-private-render-rules-test',
            storage: {
                host: STORAGE_EMULATOR_HOST,
                port: STORAGE_EMULATOR_PORT,
                rules: readFileSync(resolve(__dirname, '../../../storage.rules'), 'utf8'),
            },
        });
    });

    beforeEach(async () => {
        await testEnv.withSecurityRulesDisabled(async (ctx) => {
            await uploadBytes(ref(ctx.storage(), path), new Uint8Array([1, 2, 3]), {
                contentType: 'video/mp4',
            });
        });
    });

    afterAll(async () => {
        await testEnv?.cleanup();
    });

    const storageFor = (uid: string) => testEnv.authenticatedContext(uid, {
        email: `${uid}@example.com`,
        firebase: { sign_in_provider: 'password' },
    }).storage();

    it('denies direct reads to the owner, another project member, another account, and unauthenticated callers', async () => {
        await assertFails(getMetadata(ref(storageFor(OWNER_ID), path)));
        await assertFails(getMetadata(ref(storageFor('project-member'), path)));
        await assertFails(getMetadata(ref(storageFor('other-user'), path)));
        await assertFails(getMetadata(ref(testEnv.unauthenticatedContext().storage(), path)));
    });

    it('denies every direct client write and delete', async () => {
        const ownerRef = ref(storageFor(OWNER_ID), path);
        await assertFails(uploadBytes(ownerRef, new Uint8Array([4, 5, 6]), {
            contentType: 'video/mp4',
        }));
        await assertFails(deleteObject(ownerRef));
    });
});

describe('ephemeral audio analysis storage (/tmp/audio-analysis)', () => {
    let testEnv: RulesTestEnvironment;

    beforeAll(async () => {
        testEnv = await initializeTestEnvironment({
            projectId: `${PROJECT_ID}-audio-analysis`,
            storage: {
                host: STORAGE_EMULATOR_HOST,
                port: STORAGE_EMULATOR_PORT,
                rules: readFileSync(resolve(__dirname, '../../../storage.rules'), 'utf8'),
            },
        });
    });

    afterAll(async () => {
        await testEnv?.cleanup();
    });

    function ownerStorage() {
        return testEnv.authenticatedContext(OWNER_ID, {
            email: 'owner@example.com',
            firebase: { sign_in_provider: 'password' },
        }).storage();
    }

    function otherUserStorage() {
        return testEnv.authenticatedContext('other-user', {
            email: 'other@example.com',
            firebase: { sign_in_provider: 'password' },
        }).storage();
    }

    it('allows owner to upload audio and delete temporary analysis files', async () => {
        const audioRef = ref(ownerStorage(), `tmp/audio-analysis/${OWNER_ID}/take-1.wav`);
        await assertSucceeds(uploadBytes(audioRef, new Uint8Array([1, 2, 3]), { contentType: 'audio/wav' }));
        await assertSucceeds(deleteObject(audioRef));
    });

    it('denies non-audio uploads to temporary audio analysis directory', async () => {
        const nonAudioRef = ref(ownerStorage(), `tmp/audio-analysis/${OWNER_ID}/doc.pdf`);
        await assertFails(uploadBytes(nonAudioRef, new Uint8Array([1, 2, 3]), { contentType: 'application/pdf' }));
    });

    it('denies cross-tenant reads, writes, and deletes on temporary audio analysis files', async () => {
        const ownerFile = ref(ownerStorage(), `tmp/audio-analysis/${OWNER_ID}/take-2.flac`);
        await assertSucceeds(uploadBytes(ownerFile, new Uint8Array([1, 2, 3]), { contentType: 'audio/flac' }));

        const foreignAccess = ref(otherUserStorage(), `tmp/audio-analysis/${OWNER_ID}/take-2.flac`);
        await assertFails(getMetadata(foreignAccess));
        await assertFails(uploadBytes(foreignAccess, new Uint8Array([4, 5, 6]), { contentType: 'audio/flac' }));
        await assertFails(deleteObject(foreignAccess));

        const unauthAccess = ref(testEnv.unauthenticatedContext().storage(), `tmp/audio-analysis/${OWNER_ID}/take-2.flac`);
        await assertFails(getMetadata(unauthAccess));
        await assertFails(deleteObject(unauthAccess));
    });
});

describe('video-render-jobs (/video-render-jobs — ISSUE-1588)', () => {
    let testEnv: RulesTestEnvironment;

    beforeAll(async () => {
        testEnv = await initializeTestEnvironment({
            projectId: `${PROJECT_ID}-video-render-jobs`,
            storage: {
                host: STORAGE_EMULATOR_HOST,
                port: STORAGE_EMULATOR_PORT,
                rules: readFileSync(resolve(__dirname, '../../../storage.rules'), 'utf8'),
            },
        });
    });

    afterAll(async () => {
        await testEnv?.cleanup();
    });

    const ownerStorage = () => testEnv.authenticatedContext(OWNER_ID, {
        email: 'owner@example.com',
        firebase: { sign_in_provider: 'password' },
    }).storage();

    const otherStorage = () => testEnv.authenticatedContext('other-user', {
        email: 'other@example.com',
        firebase: { sign_in_provider: 'password' },
    }).storage();

    it('allows authenticated owner to upload and read mp4 video render artifact', async () => {
        const fileRef = ref(ownerStorage(), `video-render-jobs/${OWNER_ID}/job-1588-output.mp4`);
        await assertSucceeds(uploadBytes(fileRef, new Uint8Array([1, 2, 3]), { contentType: 'video/mp4' }));
        await assertSucceeds(getMetadata(fileRef));
    });

    it('denies non-video uploads to video-render-jobs', async () => {
        const fileRef = ref(ownerStorage(), `video-render-jobs/${OWNER_ID}/job-1588-report.json`);
        await assertFails(uploadBytes(fileRef, new Uint8Array([1, 2, 3]), { contentType: 'application/json' }));
    });

    it('denies cross-tenant and unauthenticated access to video-render-jobs', async () => {
        const otherRef = ref(otherStorage(), `video-render-jobs/${OWNER_ID}/job-1588-output.mp4`);
        await assertFails(uploadBytes(otherRef, new Uint8Array([1, 2, 3]), { contentType: 'video/mp4' }));
        await assertFails(getMetadata(otherRef));

        const unauthRef = ref(testEnv.unauthenticatedContext().storage(), `video-render-jobs/${OWNER_ID}/job-1588-output.mp4`);
        await assertFails(uploadBytes(unauthRef, new Uint8Array([1, 2, 3]), { contentType: 'video/mp4' }));
        await assertFails(getMetadata(unauthRef));
    });
});

describe('ceo_sync encrypted backups (/ceo_sync — ISSUE-1588)', () => {
    let testEnv: RulesTestEnvironment;

    beforeAll(async () => {
        testEnv = await initializeTestEnvironment({
            projectId: `${PROJECT_ID}-ceo-sync`,
            storage: {
                host: STORAGE_EMULATOR_HOST,
                port: STORAGE_EMULATOR_PORT,
                rules: readFileSync(resolve(__dirname, '../../../storage.rules'), 'utf8'),
            },
        });
    });

    afterAll(async () => {
        await testEnv?.cleanup();
    });

    const ownerStorage = () => testEnv.authenticatedContext(OWNER_ID, {
        email: 'owner@example.com',
        firebase: { sign_in_provider: 'password' },
    }).storage();

    const otherStorage = () => testEnv.authenticatedContext('other-user', {
        email: 'other@example.com',
        firebase: { sign_in_provider: 'password' },
    }).storage();

    it('allows authenticated owner to upload and read backup payload and manifest', async () => {
        const dataRef = ref(ownerStorage(), `ceo_sync/${OWNER_ID}/backup-1588/data.enc`);
        const manifestRef = ref(ownerStorage(), `ceo_sync/${OWNER_ID}/backup-1588/manifest.json`);

        await assertSucceeds(uploadBytes(dataRef, new Uint8Array([10, 20, 30])));
        await assertSucceeds(uploadBytes(manifestRef, new Uint8Array([123, 125]), { contentType: 'application/json' }));

        await assertSucceeds(getMetadata(dataRef));
        await assertSucceeds(getMetadata(manifestRef));
    });

    it('denies cross-tenant and unauthenticated access to ceo_sync', async () => {
        const foreignRef = ref(otherStorage(), `ceo_sync/${OWNER_ID}/backup-1588/data.enc`);
        await assertFails(uploadBytes(foreignRef, new Uint8Array([1])));
        await assertFails(getMetadata(foreignRef));

        const unauthRef = ref(testEnv.unauthenticatedContext().storage(), `ceo_sync/${OWNER_ID}/backup-1588/data.enc`);
        await assertFails(uploadBytes(unauthRef, new Uint8Array([1])));
        await assertFails(getMetadata(unauthRef));
    });
});

describe('white-glove asset ingestion (/ingest/white-glove — ISSUE-1588)', () => {
    let testEnv: RulesTestEnvironment;

    beforeAll(async () => {
        testEnv = await initializeTestEnvironment({
            projectId: `${PROJECT_ID}-white-glove`,
            storage: {
                host: STORAGE_EMULATOR_HOST,
                port: STORAGE_EMULATOR_PORT,
                rules: readFileSync(resolve(__dirname, '../../../storage.rules'), 'utf8'),
            },
        });
    });

    afterAll(async () => {
        await testEnv?.cleanup();
    });

    const artistStorage = () => testEnv.authenticatedContext('artist-1588', {
        email: 'artist@example.com',
        firebase: { sign_in_provider: 'password' },
    }).storage();

    const otherStorage = () => testEnv.authenticatedContext('other-artist', {
        email: 'other@example.com',
        firebase: { sign_in_provider: 'password' },
    }).storage();

    it('allows authenticated artist to upload and read audio, visual, and archive files', async () => {
        const audioRef = ref(artistStorage(), 'ingest/white-glove/artist-1588/audio/track1.wav');
        await assertSucceeds(uploadBytes(audioRef, new Uint8Array([1, 2, 3]), { contentType: 'audio/wav' }));
        await assertSucceeds(getMetadata(audioRef));

        const zipRef = ref(artistStorage(), 'ingest/white-glove/artist-1588/archive/masters.zip');
        await assertSucceeds(uploadBytes(zipRef, new Uint8Array([1, 2, 3]), { contentType: 'application/zip' }));
        await assertSucceeds(getMetadata(zipRef));
    });

    it('denies cross-tenant and unauthenticated access to white-glove ingestion', async () => {
        const foreignRef = ref(otherStorage(), 'ingest/white-glove/artist-1588/audio/track1.wav');
        await assertFails(uploadBytes(foreignRef, new Uint8Array([1, 2, 3]), { contentType: 'audio/wav' }));
        await assertFails(getMetadata(foreignRef));

        const unauthRef = ref(testEnv.unauthenticatedContext().storage(), 'ingest/white-glove/artist-1588/audio/track1.wav');
        await assertFails(uploadBytes(unauthRef, new Uint8Array([1, 2, 3]), { contentType: 'audio/wav' }));
        await assertFails(getMetadata(unauthRef));
    });
});

describe('distribution delivery receipts (/distribution/receipts — ISSUE-1588)', () => {
    let testEnv: RulesTestEnvironment;
    const releaseId = 'release-1588-doc';

    beforeAll(async () => {
        testEnv = await initializeTestEnvironment({
            projectId: 'indii-music-founder',
            firestore: {
                host: FIRESTORE_EMULATOR_HOST,
                port: FIRESTORE_EMULATOR_PORT,
                rules: readFileSync(resolve(__dirname, '../../../firestore.rules'), 'utf8'),
            },
            storage: {
                host: STORAGE_EMULATOR_HOST,
                port: STORAGE_EMULATOR_PORT,
                rules: readFileSync(resolve(__dirname, '../../../storage.rules'), 'utf8'),
            },
        });

        // Seed release document with owner
        await testEnv.withSecurityRulesDisabled(async (ctx) => {
            await setDoc(doc(ctx.firestore(), 'releases', releaseId), {
                userId: OWNER_ID,
                title: 'Test Album',
                status: 'submitted',
            });
        });
    });

    afterAll(async () => {
        await testEnv?.cleanup();
    });

    const ownerStorage = () => testEnv.authenticatedContext(OWNER_ID, {
        email: 'owner@example.com',
        firebase: { sign_in_provider: 'password' },
    }).storage();

    const otherStorage = () => testEnv.authenticatedContext('other-user', {
        email: 'other@example.com',
        firebase: { sign_in_provider: 'password' },
    }).storage();

    it('allows authenticated owner of release to upload and read delivery receipt', async () => {
        const receiptRef = ref(ownerStorage(), `distribution/receipts/${releaseId}/receipt_init.json`);
        await assertSucceeds(uploadBytes(receiptRef, new Uint8Array([123, 125]), { contentType: 'application/json' }));
        await assertSucceeds(getMetadata(receiptRef));
    });

    it('denies update or deletion of immutable delivery receipts', async () => {
        const receiptRef = ref(ownerStorage(), `distribution/receipts/${releaseId}/receipt_single.json`);
        await assertSucceeds(uploadBytes(receiptRef, new Uint8Array([123, 125]), { contentType: 'application/json' }));
        await assertFails(uploadBytes(receiptRef, new Uint8Array([123, 125]), { contentType: 'application/json' }));
        await assertFails(deleteObject(receiptRef));
    });

    it('denies non-owner and unauthenticated access to delivery receipts', async () => {
        const foreignRef = ref(otherStorage(), `distribution/receipts/${releaseId}/receipt_other.json`);
        await assertFails(uploadBytes(foreignRef, new Uint8Array([123, 125]), { contentType: 'application/json' }));
        await assertFails(getMetadata(foreignRef));

        const unauthRef = ref(testEnv.unauthenticatedContext().storage(), `distribution/receipts/${releaseId}/receipt_unauth.json`);
        await assertFails(uploadBytes(unauthRef, new Uint8Array([123, 125]), { contentType: 'application/json' }));
        await assertFails(getMetadata(unauthRef));
    });

    it('denies receipt upload for non-existent release', async () => {
        const missingReleaseRef = ref(ownerStorage(), 'distribution/receipts/non-existent-release-1588/receipt.json');
        await assertFails(uploadBytes(missingReleaseRef, new Uint8Array([123, 125]), { contentType: 'application/json' }));
    });
});

describe('client asset and likeness deletion lifecycle (ISSUE-1589)', () => {
    let testEnv: RulesTestEnvironment;

    beforeAll(async () => {
        testEnv = await initializeTestEnvironment({
            projectId: `${PROJECT_ID}-deletion-lifecycle`,
            storage: {
                host: STORAGE_EMULATOR_HOST,
                port: STORAGE_EMULATOR_PORT,
                rules: readFileSync(resolve(__dirname, '../../../storage.rules'), 'utf8'),
            },
        });
    });

    afterAll(async () => {
        await testEnv?.cleanup();
    });

    const ownerStorage = () => testEnv.authenticatedContext(OWNER_ID, {
        email: 'owner@example.com',
        firebase: { sign_in_provider: 'password' },
    }).storage();

    const otherStorage = () => testEnv.authenticatedContext('other-user', {
        email: 'other@example.com',
        firebase: { sign_in_provider: 'password' },
    }).storage();

    it('allows owner to upload and delete assets, thumbnails, audio, likeness, and brandKit files', async () => {
        const assetRef = ref(ownerStorage(), `users/${OWNER_ID}/assets/img-1589.png`);
        const thumbRef = ref(ownerStorage(), `users/${OWNER_ID}/thumbnails/img-1589.png`);
        const audioRef = ref(ownerStorage(), `users/${OWNER_ID}/audio/song-1589.wav`);
        const likenessRef = ref(ownerStorage(), `users/${OWNER_ID}/likeness/face-1589.webp`);
        const fontRef = ref(ownerStorage(), `users/${OWNER_ID}/brandKit/fonts/font-1589.ttf`);

        await assertSucceeds(uploadBytes(assetRef, new Uint8Array([1, 2, 3]), { contentType: 'image/png' }));
        await assertSucceeds(uploadBytes(thumbRef, new Uint8Array([1, 2, 3]), { contentType: 'image/png' }));
        await assertSucceeds(uploadBytes(audioRef, new Uint8Array([1, 2, 3]), { contentType: 'audio/wav' }));
        await assertSucceeds(uploadBytes(likenessRef, new Uint8Array([1, 2, 3]), { contentType: 'image/webp' }));
        await assertSucceeds(uploadBytes(fontRef, new Uint8Array([1, 2, 3]), { contentType: 'font/ttf' }));

        await assertSucceeds(deleteObject(assetRef));
        await assertSucceeds(deleteObject(thumbRef));
        await assertSucceeds(deleteObject(audioRef));
        await assertSucceeds(deleteObject(likenessRef));
        await assertSucceeds(deleteObject(fontRef));
    });

    it('denies delete on other protected user topLevels', async () => {
        const protectedRef = ref(ownerStorage(), `users/${OWNER_ID}/brand_assets/logo-1589.png`);
        await assertSucceeds(uploadBytes(protectedRef, new Uint8Array([1, 2, 3]), { contentType: 'image/png' }));
        await assertFails(deleteObject(protectedRef));
    });

    it('denies cross-tenant and unauthenticated deletion of user assets and likeness images', async () => {
        const likenessRef = ref(ownerStorage(), `users/${OWNER_ID}/likeness/biometric-ref-1589.webp`);
        await assertSucceeds(uploadBytes(likenessRef, new Uint8Array([1, 2, 3]), { contentType: 'image/webp' }));

        const foreignRef = ref(otherStorage(), `users/${OWNER_ID}/likeness/biometric-ref-1589.webp`);
        await assertFails(deleteObject(foreignRef));

        const unauthRef = ref(testEnv.unauthenticatedContext().storage(), `users/${OWNER_ID}/likeness/biometric-ref-1589.webp`);
        await assertFails(deleteObject(unauthRef));
    });
});

describe('plan storage limit (usage/storage.overLimitUntil)', () => {
    let testEnv: RulesTestEnvironment;
    const usagePath = `users/${OWNER_ID}/usage/storage`;
    const bytes = new Uint8Array([1, 2, 3, 4]);

    beforeAll(async () => {
        testEnv = await initializeTestEnvironment({
            // Cross-service Storage Rules reads are routed through the CLI's
            // active emulator project, so this suite must use that same ID.
            projectId: 'indii-music-founder',
            firestore: {
                host: FIRESTORE_EMULATOR_HOST,
                port: FIRESTORE_EMULATOR_PORT,
                rules: readFileSync(resolve(__dirname, '../../../firestore.rules'), 'utf8'),
            },
            storage: {
                host: STORAGE_EMULATOR_HOST,
                port: STORAGE_EMULATOR_PORT,
                rules: readFileSync(resolve(__dirname, '../../../storage.rules'), 'utf8'),
            },
        });
    });

    beforeEach(async () => {
        await testEnv.clearFirestore();
    });

    afterAll(async () => {
        await testEnv?.cleanup();
    });

    const ownerStorage = () => testEnv.authenticatedContext(OWNER_ID, {
        email: 'owner@example.com',
        firebase: { sign_in_provider: 'password' },
    }).storage();

    async function setOverLimitUntil(until: Date | null) {
        await testEnv.withSecurityRulesDisabled(async (ctx) => {
            await setDoc(doc(ctx.firestore(), usagePath), { totalBytes: 11, limitGB: 10, overLimitUntil: until });
        });
    }

    it('allows uploads before any storage scan has run', async () => {
        await assertSucceeds(uploadBytes(ref(ownerStorage(), `users/${OWNER_ID}/assets/a.png`), bytes, { contentType: 'image/png' }));
    });

    it('refuses new uploads while the account is over its plan storage', async () => {
        await setOverLimitUntil(new Date(Date.now() + 60 * 60 * 1000));
        await assertFails(uploadBytes(ref(ownerStorage(), `users/${OWNER_ID}/assets/a.png`), bytes, { contentType: 'image/png' }));
        await assertFails(uploadBytes(ref(ownerStorage(), `videos/${OWNER_ID}/clip.mp4`), bytes, { contentType: 'video/mp4' }));
        await assertFails(uploadBytes(ref(ownerStorage(), `creative/${OWNER_ID}/ref.png`), bytes, { contentType: 'image/png' }));
        await assertFails(uploadBytes(ref(ownerStorage(), `stems/${OWNER_ID}/vox.wav`), bytes, { contentType: 'audio/wav' }));
    });

    it('allows uploads again once the over-limit hold has passed', async () => {
        await setOverLimitUntil(new Date(Date.now() - 60 * 1000));
        await assertSucceeds(uploadBytes(ref(ownerStorage(), `users/${OWNER_ID}/assets/a.png`), bytes, { contentType: 'image/png' }));
    });

    it('still lets an over-limit owner delete files to make room', async () => {
        const asset = ref(ownerStorage(), `users/${OWNER_ID}/assets/a.png`);
        await assertSucceeds(uploadBytes(asset, bytes, { contentType: 'image/png' }));
        await setOverLimitUntil(new Date(Date.now() + 60 * 60 * 1000));
        await assertSucceeds(deleteObject(asset));
    });

    it('does not let the owner clear the over-limit flag themselves', async () => {
        await setOverLimitUntil(new Date(Date.now() + 60 * 60 * 1000));
        const ownerDb = testEnv.authenticatedContext(OWNER_ID, {
            email: 'owner@example.com',
            firebase: { sign_in_provider: 'password' },
        }).firestore();
        await assertFails(setDoc(doc(ownerDb, usagePath), { overLimitUntil: null }, { merge: true }));
    });
});
