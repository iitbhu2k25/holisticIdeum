import SignInPage from "../../shared/auth/SignInPage";

// Superuser sign-in, linked from the footer. Normal user accounts are refused here.
export default function AdminLoginPage() {
  return (
    <SignInPage
      portal="admin"
      title="Data Admin sign in"
      subtitle="Data upload and management"
      defaultNext="/admin/datasets"
      note="New Data Admin registrations require manual approval before uploading data."
    />
  );
}
