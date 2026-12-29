export const CentraIdFormat = () => (
  <div className="space-y-2">
    <p>
      Community Engagement Short-Term Hardship Exception submission IDs must follow the format
      SS-CE-YY-### to include:
    </p>
    <ul className="list-disc ml-7 space-y-2" role="list">
      <li>SS = 2-character state abbreviation</li>
      <li>CE = Community Engagement indicator (will always be CE, cannot be changed)</li>
      <li>YY = 2 digits corresponding to the submission year</li>
      <li>### = 3-digit submission number</li>
    </ul>
  </div>
);
