import { Types } from "mongoose";

declare global {
  namespace Express {
    interface Request {
      student?: Types.ObjectId;
      admin?: Types.ObjectId;
      parent?: Types.ObjectId;
      teacher?: Types.ObjectId;
    }
  }
}
