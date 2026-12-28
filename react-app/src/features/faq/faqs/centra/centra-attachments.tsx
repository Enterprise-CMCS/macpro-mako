import { CE_ATTACHMENT_LABELS } from "shared-types";

export const CentraAttachments = () => (
  <div className="space-y-2">
    <p>Note: “*” indicates a required attachment.</p>
    <table className="faq-table border-collapse border border-gray-300 w-full">
      <thead>
        <tr>
          <th className="border border-gray-300 px-4 py-2">Attachment Name</th>
          <th className="border border-gray-300 px-4 py-2">Description</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td className="border border-gray-300 px-4 py-2">{CE_ATTACHMENT_LABELS.ceTemplate}</td>
          <td className="border border-gray-300 px-4 py-2"></td>
        </tr>
        <tr>
          <td className="border border-gray-300 px-4 py-2">{CE_ATTACHMENT_LABELS.other}</td>
          <td className="border border-gray-300 px-4 py-2">
            {`Any other documents that are supplemental to the state's Short-Term Hardship Request`}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
);
