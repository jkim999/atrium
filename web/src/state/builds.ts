/**
 * Builds the app has loaded, their reviews, and what a running review is doing.
 * A session's row needs none of this (its entry carries the phase mark); the
 * Build tab loads the build it shows and the socket keeps it current.
 */
import {
  BuildViewSchema, ReviewPreviewSchema, ReviewSchema, ReviewerStatusSchema,
  type BuildView, type PatchBuildBody, type Review, type ReviewPreview, type ReviewerStatus, type ServerEvent, type StartReviewBody,
} from '@shared/schema';
import { create } from 'zustand';
import { api } from '../api/client';

export type ReviewActivity = { reviewId: string; text: string; elapsedMs: number; at: number };

type BuildsState = {
  byId: Record<string, BuildView>;
  /** By build id: the last thing its running review reported. */
  activity: Record<string, ReviewActivity>;
  reviewers: ReviewerStatus[] | null;
};

export const useBuilds = create<BuildsState>()(() => ({ byId: {}, activity: {}, reviewers: null }));

const path = (id: string, rest = ''): string => `/builds/${encodeURIComponent(id)}${rest}`;

function put(build: BuildView): BuildView {
  useBuilds.setState((s) => ({ byId: { ...s.byId, [build.id]: build } }));
  return build;
}

function drop(id: string): void {
  useBuilds.setState((s) => {
    const { [id]: _gone, ...byId } = s.byId;
    const { [id]: _quiet, ...activity } = s.activity;
    return { byId, activity };
  });
}

/** A review the server answered with, placed among its build's (the socket's copy of the build follows). */
function putReview(review: Review): Review {
  useBuilds.setState((s) => {
    const build = s.byId[review.buildId];
    if (build === undefined) return s;
    const reviews = [...build.reviews.filter((r) => r.id !== review.id), review].sort((a, b) => a.startedAt - b.startedAt);
    return { byId: { ...s.byId, [build.id]: { ...build, reviews } } };
  });
  return review;
}

const asBuild = (data: unknown): BuildView => put(BuildViewSchema.parse(data));
const asReview = (data: unknown): Review => putReview(ReviewSchema.parse(data));

export async function loadBuild(id: string): Promise<BuildView> {
  return asBuild(await api.get<unknown>(path(id)));
}

export async function loadReviewers(): Promise<ReviewerStatus[]> {
  const reviewers = ReviewerStatusSchema.array().parse(await api.get<unknown>('/reviewers'));
  useBuilds.setState({ reviewers });
  return reviewers;
}

export async function createBuild(sessionId: string): Promise<BuildView> {
  return asBuild(await api.post<unknown>('/builds', { sessionId }));
}

export async function patchBuild(id: string, patch: PatchBuildBody): Promise<BuildView> {
  return asBuild(await api.patch<unknown>(path(id), patch));
}

export async function setMember(id: string, sessionId: string, member: boolean): Promise<BuildView> {
  return asBuild(await api.post<unknown>(path(id, '/sessions'), { sessionId, member }));
}

export async function removeBuild(id: string): Promise<void> {
  await api.delete<unknown>(path(id));
  drop(id);
}

export async function previewReview(id: string): Promise<ReviewPreview> {
  return ReviewPreviewSchema.parse(await api.get<unknown>(path(id, '/review-preview')));
}

export async function startReview(id: string, body: StartReviewBody): Promise<Review> {
  return asReview(await api.post<unknown>(path(id, '/reviews'), body));
}

export async function cancelReview(id: string, reviewId: string): Promise<Review> {
  return asReview(await api.post<unknown>(path(id, `/reviews/${reviewId}/cancel`), {}));
}

export async function setFinding(id: string, reviewId: string, findingId: string, state: 'open' | 'dismissed'): Promise<Review> {
  return asReview(await api.patch<unknown>(path(id, `/reviews/${reviewId}/findings/${encodeURIComponent(findingId)}`), { state }));
}

export async function sendFindings(id: string, reviewId: string, findingIds: string[], sessionId: string): Promise<Review> {
  return asReview(await api.post<unknown>(path(id, `/reviews/${reviewId}/send`), { findingIds, sessionId }));
}

export function applyBuildEvent(event: ServerEvent): void {
  if (event.type === 'build.changed') {
    put(event.build);
    // A review that is no longer running has nothing more to report.
    if (!event.build.reviews.some((r) => r.status === 'running')) {
      useBuilds.setState((s) => {
        const { [event.build.id]: _quiet, ...activity } = s.activity;
        return { activity };
      });
    }
  } else if (event.type === 'build.removed') {
    drop(event.buildId);
  } else if (event.type === 'review.activity') {
    const { buildId, reviewId, text, elapsedMs } = event;
    useBuilds.setState((s) => ({ activity: { ...s.activity, [buildId]: { reviewId, text, elapsedMs, at: Date.now() } } }));
  }
}

export function useBuild(id: string | undefined): BuildView | null {
  return useBuilds((s) => (id === undefined ? null : (s.byId[id] ?? null)));
}

export function resetBuildsForTests(): void {
  useBuilds.setState({ byId: {}, activity: {}, reviewers: null });
}
