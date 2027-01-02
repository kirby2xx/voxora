-- Role gradients and icons, and roles people get on joining or choose for themselves.
ALTER TABLE "Role" ADD COLUMN "color2" TEXT, ADD COLUMN "iconUrl" TEXT, ADD COLUMN "emoji" TEXT, ADD COLUMN "autoAssign" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "selfAssign" BOOLEAN NOT NULL DEFAULT false;
