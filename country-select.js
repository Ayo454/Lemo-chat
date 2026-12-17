window.populateCountrySelect = async (select, preferredCountry = "") => {
  const response = await fetch("/api/countries");
  const data = await response.json();
  if (!response.ok || !Array.isArray(data.countries)) {
    throw new Error(data.error || "Country options could not be loaded.");
  }
  const localeCountry = navigator.language.match(/-([A-Za-z]{2})$/)?.[1]?.toUpperCase() || "";
  const options = data.countries;
  select.replaceChildren(new Option("Choose a country", ""));
  options.forEach((country) => {
    select.add(new Option(`${country.name} (${country.callingCode})`, country.code));
  });
  const selected = options.some((country) => country.code === preferredCountry)
    ? preferredCountry
    : options.some((country) => country.code === localeCountry)
      ? localeCountry
      : options.some((country) => country.code === "NG")
        ? "NG"
        : "";
  select.value = selected;
  const phoneInput = select.closest("form")?.querySelector('[name="phone"]');
  const updatePhonePlaceholder = () => {
    const country = options.find((item) => item.code === select.value);
    if (phoneInput && country) phoneInput.placeholder = `${country.callingCode} …`;
  };
  select.addEventListener("change", updatePhonePlaceholder);
  updatePhonePlaceholder();
  return options;
};
