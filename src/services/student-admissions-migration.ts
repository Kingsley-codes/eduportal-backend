import mongoose, { type Types } from "mongoose";
import Student from "../models/student.model.js";

type Contact = {
  name: string;
  relationship: string;
  phone: string;
  email?: string;
  address?: string;
};

interface LegacyStudentContacts {
  _id: Types.ObjectId;
  contact?: Contact;
  secondContact?: Contact;
  emergencyContact?: Contact;
}

interface LegacyApplication {
  _id: Types.ObjectId;
  email: string;
  firstName: string;
  lastName: string;
  address: string;
  phone?: string;
  dateOfBirth?: Date;
  gender?: string;
  previousSchool?: string;
  emergency: Contact;
  photo?: { publicId?: string; format?: string };
  passwordHash?: string;
  levelId: Types.ObjectId;
  departmentId?: Types.ObjectId | null;
  status: "pending" | "approved" | "rejected";
  version: number;
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  reason?: string;
  studentId?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export async function migrateStudentAdmissions() {
  await Student.createIndexes();
  // The old unique index permits only one student without a number.
  for (const index of await Student.collection.indexes()) {
    if (index.name === "studentID_1" && index.unique && !index.sparse) {
      try {
        await Student.collection.dropIndex(index.name);
      } catch (error) {
        if (!(
          error instanceof mongoose.mongo.MongoServerError && error.code === 27
        ))
          throw error;
      }
    }
  }

  const legacy =
    mongoose.connection.collection<LegacyApplication>("admissions");
  const students = mongoose.connection.collection<LegacyStudentContacts>(
    Student.collection.name,
  );
  for await (const application of legacy.find()) {
    if (await Student.exists({ "admission._id": application._id })) continue;

    const admission = {
      _id: application._id,
      status: application.status,
      levelId: application.levelId,
      departmentId: application.departmentId ?? null,
      submittedAt: application.createdAt,
      version: application.version,
      reviewedBy: application.reviewedBy,
      reviewedAt: application.reviewedAt,
      reason: application.reason,
      ...(application.status === "approved"
        ? {}
        : { passwordHash: application.passwordHash }),
    };
    const student =
      application.status === "approved"
        ? await Student.exists({ _id: application.studentId })
        : await Student.exists({ email: application.email });
    if (student) {
      if (student._id.equals(application._id)) continue;
      if (application.status === "pending")
        throw new Error(
          `Pending application ${application._id} conflicts with an existing student`,
        );
      const existing = await students.findOne(
        { _id: student._id },
        { projection: { emergencyContact: 1 } },
      );
      const result = await Student.collection.updateOne(
        {
          _id: student._id,
          $or: [
            { admission: { $exists: false } },
            { "admission._id": application._id },
          ],
        },
        {
          $set: {
            admission,
            ...(!existing?.emergencyContact && application.emergency
              ? { emergencyContact: application.emergency }
              : {}),
          },
        },
        { ignoreUndefined: true },
      );
      if (!result.matchedCount)
        throw new Error(
          `Cannot link legacy application ${application._id} to its student`,
        );
      continue;
    }
    if (application.status === "approved")
      throw new Error(
        `Cannot find the student for legacy application ${application._id}`,
      );

    await Student.collection.updateOne(
      { _id: application._id },
      {
        $setOnInsert: {
          email: application.email,
          firstName: application.firstName,
          lastName: application.lastName,
          address: application.address,
          phone: application.phone,
          dateOfBirth: application.dateOfBirth,
          gender: application.gender,
          previousSchool: application.previousSchool,
          contact: application.emergency,
          profilePhoto: application.photo,
          status: "pending",
          admission,
          sessionVersion: 0,
          familyLinkRevision: 0,
          createdAt: application.createdAt,
          updatedAt: application.updatedAt,
          __v: 0,
        },
      },
      { upsert: true, ignoreUndefined: true },
    );
  }

  const archive = mongoose.connection.collection("studentcontactarchives");
  const legacyContacts = { emergencyContact: { $exists: true } };
  for await (const student of students.find(legacyContacts, {
    projection: { contact: 1, secondContact: 1, emergencyContact: 1 },
  })) {
    const { _id, contact, secondContact, emergencyContact } = student;
    const canPromote =
      emergencyContact?.name && emergencyContact.phone && emergencyContact.relationship;
    // Preserve displaced contacts without turning old guardian details into account links.
    if (
      (canPromote && (contact || secondContact)) ||
      (!canPromote && emergencyContact)
    ) {
      await archive.updateOne(
        { _id },
        {
          $setOnInsert: canPromote
            ? { contact, secondContact }
            : { incompleteContact: emergencyContact },
        },
        { upsert: true, ignoreUndefined: true },
      );
    }
    await students.updateOne(
      { _id, ...legacyContacts },
      canPromote
        ? {
            $set: { contact: emergencyContact },
            $unset: { emergencyContact: "", secondContact: "" },
          }
        : { $unset: { emergencyContact: "" } },
    );
  }
}
