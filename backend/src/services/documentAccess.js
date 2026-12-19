export function getReadableDocumentFilter(user) {
  const organizationFilter = { organizationId: user.organizationId };
  if (user.role === "organization_admin") {
    return organizationFilter;
  }

  return {
    ...organizationFilter,
    $or: [
      { uploadedBy: user.id },
      { "permissions.userIds": user.id },
      { "permissions.roles": user.role },
    ],
  };
}
