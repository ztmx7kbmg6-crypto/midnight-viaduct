export async function openCar(page,online=false){
  if(await page.locator('#title-enter').isVisible())await page.locator('#title-enter').click();
  if(await page.locator('#wizard-solo').isVisible())await page.locator(online?'#wizard-online':'#wizard-solo').click();
}
export async function openCourse(page,online=false){
  await openCar(page,online);
  if(await page.locator('#wizard-car-preview').isVisible())await page.locator('#wizard-next').click();
  if(await page.locator('#wizard-handling').isVisible())await page.locator('#wizard-next').click();
}
export async function openTime(page,online=false){
  await openCourse(page,online);
  if(await page.locator('#wizard-routes').isVisible())await page.locator('#wizard-next').click();
}
export async function launchSetup(page,online=false){
  await openTime(page,online);
  await page.locator('#wizard-next').click();
}
export async function selectTime(page,day){
  await openTime(page);
  await page.locator(`label:has(input[name="day"][value="${day}"])`).click();
}
