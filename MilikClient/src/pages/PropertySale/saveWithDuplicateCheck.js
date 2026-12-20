// Leads and buyers typed in by hand are checked for an existing customer with the same phone number.
// The server answers 409 DUPLICATE_PHONE; the user can still save on purpose (it is logged).
// Returns undefined when the user chose not to save.
export const saveWithDuplicateCheck = async (create, payload, confirm) => {
  try {
    return { saved: await create(payload) };
  } catch (err) {
    const data = err?.response?.data;
    if (err?.response?.status !== 409 || data?.code !== "DUPLICATE_PHONE") throw err;
    const go = await confirm({
      title: "Possible duplicate customer",
      message: `${data.message} Save this one anyway?`,
      confirmText: "Save anyway",
    });
    if (!go) return undefined;
    return { saved: await create({ ...payload, allowDuplicate: true }) };
  }
};
