CREATE TYPE "UserRole" AS ENUM ('FAN', 'ADMIN');
CREATE TYPE "MatchStatus" AS ENUM ('LIVE', 'COMPLETED');
CREATE TYPE "PredictionBucket" AS ENUM ('ZERO_TO_FIVE', 'SIX_TO_TEN', 'ELEVEN_PLUS');
CREATE TYPE "PredictionStatus" AS ENUM ('PENDING', 'SCORED');
CREATE TYPE "ExtraType" AS ENUM ('NONE', 'WIDE', 'NO_BALL', 'BYE', 'LEG_BYE');

CREATE TABLE "User" (
  "id" TEXT PRIMARY KEY,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL UNIQUE,
  "passwordHash" TEXT NOT NULL,
  "role" "UserRole" NOT NULL DEFAULT 'FAN',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "Match" (
  "id" TEXT PRIMARY KEY,
  "title" TEXT NOT NULL,
  "teamA" TEXT NOT NULL,
  "teamB" TEXT NOT NULL,
  "battingTeam" TEXT NOT NULL,
  "bowlingTeam" TEXT NOT NULL,
  "status" "MatchStatus" NOT NULL DEFAULT 'LIVE',
  "cycleNumber" INTEGER NOT NULL DEFAULT 1,
  "currentInnings" INTEGER NOT NULL DEFAULT 1,
  "totalRuns" INTEGER NOT NULL DEFAULT 0,
  "wickets" INTEGER NOT NULL DEFAULT 0,
  "legalBalls" INTEGER NOT NULL DEFAULT 0,
  "lastSeq" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Match_totalRuns_check" CHECK ("totalRuns" >= 0),
  CONSTRAINT "Match_wickets_check" CHECK ("wickets" >= 0),
  CONSTRAINT "Match_lastSeq_check" CHECK ("lastSeq" >= 0)
);

CREATE TABLE "Ball" (
  "id" TEXT PRIMARY KEY,
  "matchId" TEXT NOT NULL,
  "seq" INTEGER NOT NULL,
  "cycleNumber" INTEGER NOT NULL,
  "innings" INTEGER NOT NULL,
  "overNumber" INTEGER NOT NULL,
  "ballNumber" INTEGER NOT NULL,
  "batterName" TEXT NOT NULL,
  "bowlerName" TEXT NOT NULL,
  "batterRuns" INTEGER NOT NULL DEFAULT 0,
  "extraRuns" INTEGER NOT NULL DEFAULT 0,
  "totalRuns" INTEGER NOT NULL DEFAULT 0,
  "isLegal" BOOLEAN NOT NULL DEFAULT true,
  "isWicket" BOOLEAN NOT NULL DEFAULT false,
  "extraType" "ExtraType" NOT NULL DEFAULT 'NONE',
  "dismissalType" TEXT,
  "commentary" TEXT,
  "commentaryGeneratedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Ball_matchId_seq_key" UNIQUE ("matchId", "seq"),
  CONSTRAINT "Ball_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "Ball_matchId_cycleNumber_innings_overNumber_idx" ON "Ball"("matchId", "cycleNumber", "innings", "overNumber");

CREATE TABLE "Prediction" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "matchId" TEXT NOT NULL,
  "cycleNumber" INTEGER NOT NULL,
  "innings" INTEGER NOT NULL,
  "overNumber" INTEGER NOT NULL,
  "bucket" "PredictionBucket" NOT NULL,
  "points" INTEGER NOT NULL DEFAULT 0,
  "status" "PredictionStatus" NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Prediction_user_match_over_key" UNIQUE ("userId", "matchId", "cycleNumber", "innings", "overNumber"),
  CONSTRAINT "Prediction_points_check" CHECK ("points" >= 0),
  CONSTRAINT "Prediction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Prediction_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "Prediction_matchId_cycleNumber_innings_overNumber_idx" ON "Prediction"("matchId", "cycleNumber", "innings", "overNumber");

CREATE TABLE "OverResult" (
  "id" TEXT PRIMARY KEY,
  "matchId" TEXT NOT NULL,
  "cycleNumber" INTEGER NOT NULL,
  "innings" INTEGER NOT NULL,
  "overNumber" INTEGER NOT NULL,
  "totalRuns" INTEGER NOT NULL,
  "bucket" "PredictionBucket" NOT NULL,
  "completedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OverResult_match_over_key" UNIQUE ("matchId", "cycleNumber", "innings", "overNumber"),
  CONSTRAINT "OverResult_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "ChatMessage" (
  "id" TEXT PRIMARY KEY,
  "matchId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ChatMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ChatMessage_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ChatMessage_matchId_createdAt_idx" ON "ChatMessage"("matchId", "createdAt");
