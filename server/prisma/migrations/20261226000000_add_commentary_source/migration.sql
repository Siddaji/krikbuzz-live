CREATE TYPE "CommentarySource" AS ENUM ('GEMINI', 'FALLBACK');
ALTER TABLE "Ball"
  ADD COLUMN "commentarySource" "CommentarySource";
