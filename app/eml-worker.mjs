// Never forward raw headers or Bcc. The reader rebuilds HTML from an allowlist.
import PostalMime from "postal-mime";
import { htmlToText } from "../node_modules/postal-mime/dist/esm/text-format.js";

self.onmessage = async ({ data }) => {
  try {
    const message = await PostalMime.parse(data, {
      forceRfc822Attachments: true, maxHeadersSize: 256 * 1024,
      maxPartCount: 200, maxNestingDepth: 24
    });
    const addresses = list => (list || []).flatMap(item => item.group || [item])
      .map(item => item.address).filter(address => typeof address === "string" && address);
    self.postMessage({
      html:message.html || "",
      files:message.attachments.map(({filename,mimeType,content,contentId}) => ({filename,mimeType,content,contentId})),
      text:message.text?.trim() || (message.html ? htmlToText(message.html) : ""),
      replyTo:addresses(message.replyTo?.length ? message.replyTo : [message.from || {}]),
      to:addresses(message.to), cc:addresses(message.cc), attachments:message.attachments?.length || 0
    });
  } catch {
    self.postMessage(null);
  }
};
