import { redirect, useParams } from "@/lib/spaRouter";
import { projectHref } from "@/lib/threadTree";

/**
 * The URL threads had before they were given a segment of their own
 * (`/project/:projectId/:threadId`): a link or a bookmark saved from then still
 * opens its thread, at the address it has now.
 */
export default function LegacyThreadPage() {
  const { projectId, threadId } = useParams<{ projectId: string; threadId: string }>();
  redirect(`${projectHref(projectId)}/thread/${threadId}`);
}
